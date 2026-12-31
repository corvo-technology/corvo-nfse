import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { parseCustomerTaxId } from '@/shared/tax-id';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import type { EventOutcome } from './event-handler';
import type {
  CustomerAddress,
  ProductAddress,
  ProductOverride,
} from '../domain/connector';
import type { ProductSale } from '../domain/product-invoice-planner';
import { productKeyOf } from '../domain/product-link';
import type { IntegrationOperation } from '../domain/integration-operation';
import { IIntegrationEventRepository } from '../domain/integration-event.repository';
import { IIntegrationOperationRepository } from '../domain/integration-operation.repository';
import { selectRule } from '../domain/integration-rule';
import { IIntegrationRuleRepository } from '../domain/integration-rule.repository';
import { ConnectionService } from './connection.service';
import { OperationEmitter } from './operation-emitter.service';
import { ProductSales } from './product-sales.service';

export interface ResolveInput {
  customer?: {
    name?: string;
    taxId: string;
    email?: string;
    address?: CustomerAddress;
  };
  service?: { code?: string; description?: string };
  sendEmail?: boolean;
  /** Only for a sale that issues a product invoice (NF-e). */
  product?: ProductResolution;
}

export interface ProductResolution {
  address?: ProductAddress;
  links?: Array<{ item: number; productId: string }>;
  discountCents?: number;
  freightCents?: number;
  otherCents?: number;
  paidCents?: number;
  indIeDest?: 1 | 2 | 9;
  stateRegistration?: string;
  /** Issue although the note does not add up to what the buyer paid. */
  issueAnyway?: boolean;
  /** False only saves the data: nothing is issued. */
  issue?: boolean;
}

@Injectable()
export class OperationService {
  constructor(
    private readonly operations: IIntegrationOperationRepository,
    private readonly emitter: OperationEmitter,
    private readonly events: IIntegrationEventRepository,
    private readonly rules: IIntegrationRuleRepository,
    private readonly audit: AccountAuditRecorder,
    private readonly connections?: ConnectionService,
    private readonly products?: ProductSales,
  ) {}

  /** Sales of the workspace that wait for the client, newest first. */
  listNeedingAttention(
    tenantId: string,
    environment: ExecutionEnvironment,
    limit: number,
  ): Promise<IntegrationOperation[]> {
    return this.operations.listNeedingAttention(tenantId, environment, limit);
  }

  /** One sale with the service the connection's rule would put on its invoice. */
  async detail(
    tenantId: string,
    id: string,
    environment?: ExecutionEnvironment,
  ): Promise<{
    operation: IntegrationOperation;
    service: { code: string | null; description: string | null };
    /** What the last attempt said, for a sale that was refused when issuing. */
    lastError: string | null;
    /** Whether the invoice would be e-mailed to the customer (the client's choice for this sale, else the rule's). */
    sendEmail: boolean;
    /** What the NF-e of the sale would carry; only for a product invoice without one yet. */
    product?: ProductSale;
  }> {
    const operation = await this.get(tenantId, id, environment);
    const rules = await this.rules.listByConnection(
      operation.connectionId,
      tenantId,
    );
    const selection = selectRule(rules, operation.snapshot.items);
    const rule = 'rule' in selection ? selection.rule : null;
    const override = operation.snapshot.serviceOverride;
    const recent = await this.events.listByConnection(
      operation.connectionId,
      tenantId,
      50,
    );
    const lastError =
      recent.find((e) => e.operationId === id && e.lastError)?.lastError ??
      null;
    const text = (value: unknown) =>
      typeof value === 'string' && value ? value : null;
    const product =
      operation.noteType === 'nfe' &&
      !operation.invoiceId &&
      this.products?.enabled
        ? await this.products.draft(
            await this.connections!.get(tenantId, operation.connectionId),
            operation,
          )
        : undefined;
    return {
      operation,
      ...(product ? { product } : {}),
      lastError,
      sendEmail:
        operation.snapshot.sendEmailOverride ?? rule?.sendEmail ?? false,
      service: {
        code: override?.code ?? text(rule?.service.code),
        description:
          override?.description ??
          text(rule?.service.description) ??
          operation.snapshot.description ??
          null,
      },
    };
  }

  /**
   * Completes the data of a sale that is waiting and asks for its invoice. The invoice key
   * comes from the sale itself, so pressing the button twice never issues twice.
   */
  async resolve(
    tenantId: string,
    id: string,
    input: ResolveInput,
    environment?: ExecutionEnvironment,
  ): Promise<{ outcome: EventOutcome; operation: IntegrationOperation }> {
    const current = await this.get(tenantId, id, environment);
    if (current.invoiceId)
      throw new ConflictException({
        code: 'OPERATION_HAS_INVOICE',
        message: 'This operation already has an invoice',
      });
    if (
      current.blockReason === 'ignored_by_user' ||
      current.commercialState !== 'paid' ||
      !['needs_attention', 'none'].includes(current.fiscalStatus)
    )
      throw new ConflictException({
        code: 'OPERATION_NOT_RESOLVABLE',
        message: 'This operation is not waiting for data',
      });

    const resolution = this.toResolution(current, input);
    if (input.product)
      resolution.productOverride = await this.productOverride(
        current,
        input.product,
        resolution.customer,
      );
    if (
      resolution.customer ||
      resolution.service ||
      resolution.productOverride ||
      resolution.sendEmail !== undefined
    ) {
      const updated = await this.operations.applyResolution(
        id,
        tenantId,
        resolution,
      );
      if (!updated)
        throw new ConflictException({
          code: 'OPERATION_REQUEST_FIXED',
          message: 'The invoice request of this operation is already fixed',
        });
    }
    const saved = await this.get(tenantId, id);
    const outcome =
      input.product?.issue === false
        ? await this.emitter.review(saved)
        : await this.emitter.run(saved, { confirmed: true });
    const operation = await this.get(tenantId, id);
    await this.audit.record({
      tenantId,
      environment: operation.environment,
      action: 'integration.sale_resolved',
      target: { type: 'integration_sale', id, label: operation.provider },
      metadata: {
        provider: operation.provider,
        outcome: outcome.state,
        changed_customer: Boolean(resolution.customer),
        changed_service: Boolean(resolution.service),
        ...(input.product
          ? {
              changed_product: true,
              issue_anyway: Boolean(input.product.issueAnyway),
            }
          : {}),
      },
    });
    return { outcome, operation };
  }

  /** The client says this sale needs no invoice. It stays on record, but nothing is issued. */
  async ignore(
    tenantId: string,
    id: string,
    reason: string,
    environment?: ExecutionEnvironment,
  ): Promise<IntegrationOperation> {
    const current = await this.get(tenantId, id, environment);
    if (current.invoiceId)
      throw new ConflictException({
        code: 'OPERATION_HAS_INVOICE',
        message: 'This operation already has an invoice',
      });
    await this.operations.setFiscal(id, tenantId, 'blocked', 'ignored_by_user');
    await this.events.resolveAttention(id, tenantId);
    await this.audit.record({
      tenantId,
      environment: current.environment,
      action: 'integration.sale_ignored',
      target: { type: 'integration_sale', id, label: current.provider },
      metadata: { provider: current.provider, reason: reason.slice(0, 200) },
    });
    return this.get(tenantId, id);
  }

  private toResolution(
    current: IntegrationOperation,
    input: ResolveInput,
  ): Parameters<IIntegrationOperationRepository['applyResolution']>[2] {
    const resolution: Parameters<
      IIntegrationOperationRepository['applyResolution']
    >[2] = {};
    const customer = input.customer;
    if (customer) {
      const taxId = parseCustomerTaxId(customer.taxId);
      if (!taxId)
        throw new BadRequestException({
          code: 'INVALID_TAX_ID',
          message: 'Invalid CPF or CNPJ',
        });
      const { city, state } = customer.address ?? {};
      if (Boolean(city?.trim()) !== Boolean(state?.trim()))
        throw new BadRequestException({
          code: 'INVALID_ADDRESS',
          message: 'Send both city and state of the address, or neither',
        });
      const before = current.snapshot.customer;
      resolution.customer = {
        name: customer.name?.trim() || before?.name || null,
        email: customer.email?.trim() || before?.email || null,
        taxId: taxId.value,
        taxIdMasked: false,
        ...(customer.address ? { address: customer.address } : {}),
      };
    }
    const service = {
      ...(input.service?.code ? { code: input.service.code } : {}),
      ...(input.service?.description?.trim()
        ? { description: input.service.description.trim() }
        : {}),
    };
    if (Object.keys(service).length > 0) resolution.service = service;
    if (input.sendEmail !== undefined) resolution.sendEmail = input.sendEmail;
    return resolution;
  }

  list(
    tenantId: string,
    connectionId: string,
    limit: number,
  ): Promise<IntegrationOperation[]> {
    return this.operations.listByConnection(connectionId, tenantId, limit);
  }

  /** Fills in the customer of an operation that is waiting for it. */
  async completeCustomer(
    tenantId: string,
    id: string,
    input: { name?: string; taxId: string; email?: string },
    environment?: ExecutionEnvironment,
  ): Promise<IntegrationOperation> {
    const taxId = parseCustomerTaxId(input.taxId);
    if (!taxId)
      throw new BadRequestException({
        code: 'INVALID_TAX_ID',
        message: 'Invalid CPF or CNPJ',
      });
    const current = (await this.get(tenantId, id, environment)).snapshot
      .customer;
    const updated = await this.operations.updateCustomer(id, tenantId, {
      name: input.name ?? current?.name ?? null,
      email: input.email ?? current?.email ?? null,
      taxId: taxId.value,
      taxIdMasked: false,
    });
    if (!updated)
      throw new ConflictException({
        code: 'OPERATION_REQUEST_FIXED',
        message: 'The invoice request of this operation is already fixed',
      });
    return updated;
  }

  /** Runs the operation again, reusing the stored request when there is one. */
  async retry(
    tenantId: string,
    id: string,
    environment?: ExecutionEnvironment,
  ): Promise<EventOutcome> {
    const operation = await this.get(tenantId, id, environment);
    // An invoice only reopens the sale when asking for its cancellation failed.
    if (operation.invoiceId && operation.blockReason !== 'cancel_failed')
      throw new ConflictException({
        code: 'OPERATION_HAS_INVOICE',
        message: 'This operation already has an invoice',
      });
    return this.emitter.run(operation, { confirmed: true });
  }

  /**
   * What the client corrected, over what was corrected before. A chosen product is also linked for
   * the connection, so the next sales of the same item need no answer.
   */
  private async productOverride(
    current: IntegrationOperation,
    input: ProductResolution,
    customer: IntegrationOperation['snapshot']['customer'] | undefined,
  ): Promise<ProductOverride> {
    if (current.noteType !== 'nfe' || !this.products?.enabled)
      throw new BadRequestException({
        code: 'OPERATION_NOT_PRODUCT_INVOICE',
        message: 'This sale does not issue a product invoice',
      });
    const connection = await this.connections!.get(
      current.tenantId,
      current.connectionId,
    );
    const before = current.snapshot.productOverride ?? {};
    const override: ProductOverride = { ...before };
    if (input.address)
      override.address = {
        ...before.address,
        ...Object.fromEntries(
          Object.entries(input.address)
            .filter(([, value]) => value !== undefined && value !== null)
            .map(([key, value]) => [key, String(value).trim()]),
        ),
      };
    for (const field of [
      'discountCents',
      'freightCents',
      'otherCents',
      'paidCents',
      'indIeDest',
      'stateRegistration',
    ] as const)
      if (input[field] !== undefined && input[field] !== null)
        Object.assign(override, { [field]: input[field] });

    if (input.links?.length) {
      const catalog = await this.products.catalog(
        connection.companyId,
        connection.tenantId,
      );
      override.items = { ...before.items };
      const keys: Array<[string, string]> = [];
      for (const link of input.links) {
        const item = current.snapshot.items[link.item];
        if (!item || !catalog.some((p) => p.id === link.productId))
          throw new UnprocessableEntityException({
            code: 'INTEGRATION_PRODUCT_UNKNOWN',
            message: 'Unknown item of the sale or product of the company',
          });
        override.items[String(link.item)] = link.productId;
        const key = productKeyOf(item);
        if (key) keys.push([key, link.productId]);
      }
      for (const [key, productId] of keys)
        await this.products.saveLink(connection, key, productId);
    }

    if (input.issueAnyway) {
      const sale = await this.products.draft(connection, {
        ...current,
        snapshot: {
          ...current.snapshot,
          ...(customer ? { customer } : {}),
          productOverride: override,
        },
      });
      if (sale.totalCents !== null)
        override.acceptedDifference = {
          totalCents: sale.totalCents,
          paidCents: sale.paidCents,
        };
    }
    return override;
  }

  /** An API key only sees operations of its own environment (test or live). */
  private async get(
    tenantId: string,
    id: string,
    environment?: ExecutionEnvironment,
  ): Promise<IntegrationOperation> {
    const operation = await this.operations.findById(id, tenantId);
    if (!operation || (environment && operation.environment !== environment))
      throw new NotFoundException({
        code: 'OPERATION_NOT_FOUND',
        message: 'Operation not found',
      });
    return operation;
  }
}
