import { Injectable, Logger } from '@nestjs/common';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';
import { QuotaExceededError } from '@/modules/plans/application/quota.service';
import { IdempotencyConflictError } from '@/modules/invoice/domain/errors';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import {
  CompanyBlockedError,
  CompanyNotReadyError,
} from '@/modules/company/domain/errors';
import {
  CertificateExpiredError,
  CertificateInvalidError,
  CertificateNotFoundError,
  CertificateTaxIdMismatchError,
} from '@/modules/certificate/domain/errors';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import { parseCustomerTaxId } from '@/shared/tax-id';
import { ConnectorRegistry } from '../domain/connector-registry';
import {
  customerRefsOf,
  normalizeEmail,
  type CustomerMemoryScope,
} from '../domain/customer-memory';
import { ICustomerMemoryRepository } from '../domain/customer-memory.repository';
import { planEmission } from '../domain/emission-planner';
import {
  asksForScheduledInvoice,
  type BlockReason,
  type IntegrationOperation,
} from '../domain/integration-operation';
import { IIntegrationEventRepository } from '../domain/integration-event.repository';
import { IIntegrationOperationRepository } from '../domain/integration-operation.repository';
import { selectRule } from '../domain/integration-rule';
import { IIntegrationRuleRepository } from '../domain/integration-rule.repository';
import { InvoiceCancellationPort } from '../domain/invoice-cancellation.port';
import { InvoiceIssuancePort } from '../domain/invoice-issuance.port';
import {
  SavedCustomerPort,
  completeFromSaved,
  type KnownCustomer,
} from '../domain/saved-customer.port';
import type { EventOutcome } from './event-handler';
import { ConnectionService } from './connection.service';

/** Becomes the fiscal reason text of the cancellation (15 to 255 characters). */
const REFUND_CANCELLATION_TEXT = 'Cancelado por reembolso';

const COMMERCIAL_BLOCK: Record<string, BlockReason> = {
  refunded: 'refunded',
  disputed: 'disputed',
  pending: 'not_paid',
  canceled: 'not_paid',
};

/** Decides what an operation needs now and, when eligible, asks for the invoice. */
@Injectable()
export class OperationEmitter {
  private readonly logger = new Logger(OperationEmitter.name);

  constructor(
    private readonly connections: ConnectionService,
    private readonly operations: IIntegrationOperationRepository,
    private readonly rules: IIntegrationRuleRepository,
    private readonly issuance: InvoiceIssuancePort,
    private readonly events: IIntegrationEventRepository,
    private readonly cancellation: InvoiceCancellationPort,
    /** Optional so unit tests that do not care about notices can leave it out. */
    private readonly bus?: ApplicationEventBus,
    private readonly savedCustomers?: SavedCustomerPort,
    private readonly memory?: ICustomerMemoryRepository,
    private readonly registry?: ConnectorRegistry,
  ) {}

  /** Throws on unexpected errors so the caller retries; the frozen request makes a retry safe. */
  async run(operation: IntegrationOperation): Promise<EventOutcome> {
    const { id, tenantId } = operation;
    const connection = await this.connections.get(
      tenantId,
      operation.connectionId,
    );

    if (operation.invoiceId)
      return this.afterInvoice(operation, connection.state);
    // The client chose not to invoice this sale: a repeated notice must not bring it back.
    if (operation.blockReason === 'ignored_by_user')
      return { state: 'processed', operationId: id };

    let frozen = operation.emissionRequest ? operation : null;
    if (!frozen) {
      const rules = await this.rules.listByConnection(
        operation.connectionId,
        tenantId,
      );
      const planFor = (snapshot: IntegrationOperation['snapshot']) =>
        planEmission({
          tenantId,
          provider: operation.provider,
          connection: {
            id: connection.id,
            companyId: connection.companyId,
            state: connection.state,
            activeFrom: connection.activeFrom,
            environment: connection.environment,
            externalAccountId: operation.externalAccountId,
          },
          operation: { snapshot, commercialState: operation.commercialState },
          rules,
          now: new Date(),
        });
      let plan = planFor(await this.withSavedCustomer(operation));
      if (
        plan.kind === 'needs_attention' &&
        plan.reason === 'customer_tax_id_missing'
      ) {
        // Only here, where the sale would stop for the document: a rule that issues without
        // a customer keeps doing so, and a sale that already has one is never touched.
        const known = await this.rememberedCustomer(operation);
        if (known.kind === 'mismatch')
          return this.stop(
            operation,
            'needs_attention',
            'customer_memory_mismatch',
          );
        if (known.kind === 'found') plan = planFor(known.snapshot);
      }
      if (plan.kind === 'blocked')
        return this.stop(operation, 'blocked', plan.reason);
      if (plan.kind === 'needs_attention')
        return this.stop(operation, 'needs_attention', plan.reason);
      frozen = await this.operations.freezeEmission(id, tenantId, {
        ruleId: plan.ruleId,
        request: plan.request as unknown as Record<string, unknown>,
        requestHash: plan.requestHash,
        idempotencyKey: plan.idempotencyKey,
      });
    } else if (connection.state !== 'active') {
      return this.stop(operation, 'blocked', 'connection_inactive');
    } else if (operation.commercialState !== 'paid') {
      // The invoice may have been created by an attempt that did not get to record it.
      if (
        operation.commercialState === 'refunded' &&
        asksForScheduledInvoice(operation)
      )
        await this.cancellation.cancelBeforeIssue({
          tenantId,
          environment: operation.environment,
          idempotencyKey: operation.idempotencyKey!,
        });
      return this.stop(
        operation,
        'blocked',
        COMMERCIAL_BLOCK[operation.commercialState],
      );
    }

    try {
      const { invoiceId } = await this.issuance.issue({
        tenantId,
        environment: operation.environment,
        request: frozen.emissionRequest as unknown as CreateInvoiceDto,
        idempotencyKey: frozen.idempotencyKey!,
        connectionId: operation.connectionId,
      });
      await this.operations.setFiscal(
        id,
        tenantId,
        'submitted',
        null,
        invoiceId,
      );
      await this.events.resolveAttention(id, tenantId);
      await this.rememberCustomer(operation, frozen);
      // A refund handled while the scheduled invoice was being created found nothing to cancel.
      if (asksForScheduledInvoice(frozen)) {
        const current = await this.operations.findById(id, tenantId);
        if (current?.commercialState === 'refunded')
          return this.afterInvoice(current, connection.state);
      }
      return { state: 'processed', operationId: id };
    } catch (error) {
      // These fail before any invoice exists under the key, so the request can be released and re-planned.
      if (error instanceof FiscalValidationError) {
        await this.operations.unfreezeEmission(id, tenantId);
        return this.stop(
          operation,
          'needs_attention',
          'invoice_rejected',
          error.message,
        );
      }
      if (
        error instanceof CompanyNotReadyError ||
        error instanceof CompanyBlockedError ||
        error instanceof CertificateNotFoundError ||
        error instanceof CertificateInvalidError ||
        error instanceof CertificateExpiredError ||
        error instanceof CertificateTaxIdMismatchError
      ) {
        await this.operations.unfreezeEmission(id, tenantId);
        return this.stop(
          operation,
          'needs_attention',
          'company_not_ready',
          error.message,
        );
      }
      if (error instanceof IdempotencyConflictError)
        return this.stop(
          operation,
          'needs_attention',
          'invoice_rejected',
          error.message,
        );
      if (error instanceof QuotaExceededError)
        return this.stop(
          operation,
          'needs_attention',
          'quota_exceeded',
          error.message,
        );
      throw error;
    }
  }

  /** The sale already has its invoice: only a refund or dispute can still matter. */
  private async afterInvoice(
    operation: IntegrationOperation,
    connectionState: string,
  ): Promise<EventOutcome> {
    const { id, tenantId } = operation;
    const refunded = operation.commercialState === 'refunded';
    if (refunded && asksForScheduledInvoice(operation)) {
      if (operation.blockReason === 'refunded_before_issue')
        return this.done(operation);
      if (
        operation.blockReason !== 'cancel_requested' &&
        (await this.cancellation.cancelBeforeIssue({
          tenantId,
          environment: operation.environment,
          invoiceId: operation.invoiceId!,
        })) === 'not_issued'
      ) {
        // The note never went out, so this holds whatever "cancel on refund" says.
        await this.operations.setFiscal(
          id,
          tenantId,
          'submitted',
          'refunded_before_issue',
        );
        return this.done(operation);
      }
    }
    if (refunded || operation.commercialState === 'disputed') {
      const alreadyRequested = operation.blockReason === 'cancel_requested';
      if (
        refunded &&
        (alreadyRequested || (await this.cancelsOnRefund(operation)))
      ) {
        if (!alreadyRequested) {
          // Pausing stops new invoices, but the client's refund rule still applies to old ones.
          // We keep cancelling and leave a trace, so a surprise is easy to explain.
          if (connectionState !== 'active')
            this.logger.warn(
              `Cancelling invoice ${operation.invoiceId} on refund while the connection is ${connectionState} (operation ${id})`,
            );
          const result = await this.cancellation.cancel({
            tenantId,
            environment: operation.environment,
            invoiceId: operation.invoiceId!,
            description: REFUND_CANCELLATION_TEXT,
          });
          if (!result.ok) {
            await this.operations.setFiscal(
              id,
              tenantId,
              'needs_attention',
              'cancel_failed',
            );
            await this.tellOwners(operation, 'cancel_failed');
            return {
              state: 'needs_attention',
              operationId: id,
              lastError: result.message,
            };
          }
          await this.operations.setFiscal(
            id,
            tenantId,
            'submitted',
            'cancel_requested',
          );
        }
      } else {
        await this.operations.setFiscal(
          id,
          tenantId,
          'submitted',
          'refund_after_invoice',
        );
      }
    }
    return this.done(operation);
  }

  private async done(operation: IntegrationOperation): Promise<EventOutcome> {
    await this.events.resolveAttention(operation.id, operation.tenantId);
    return { state: 'processed', operationId: operation.id };
  }

  /**
   * The client's current choice. The rule is picked the way it is at emission (the product's
   * own, else the default) among today's rules: saving the settings replaces every rule row,
   * so the id the sale remembers may no longer exist.
   */
  private async cancelsOnRefund(
    operation: IntegrationOperation,
  ): Promise<boolean> {
    const rules = await this.rules.listByConnection(
      operation.connectionId,
      operation.tenantId,
    );
    const selection = selectRule(rules, operation.snapshot.items);
    return 'rule' in selection && selection.rule.cancelOnRefund;
  }

  private async stop(
    operation: IntegrationOperation,
    status: 'blocked' | 'needs_attention',
    reason: BlockReason,
    detail?: string,
  ): Promise<EventOutcome> {
    await this.operations.setFiscal(
      operation.id,
      operation.tenantId,
      status,
      reason,
    );
    // Ids and codes only: never the buyer's data nor the sale's content.
    this.logger.warn({
      event: 'integration_operation_stopped',
      tenantId: operation.tenantId,
      connectionId: operation.connectionId,
      operationId: operation.id,
      operationKey: operation.operationKey,
      state: status,
      reason,
    });
    if (status === 'needs_attention') await this.tellOwners(operation, reason);
    return status === 'blocked'
      ? { state: 'processed', operationId: operation.id }
      : {
          state: 'needs_attention',
          operationId: operation.id,
          lastError: detail ?? reason,
        };
  }

  /**
   * A sale that waits for the client is announced once (the listener dedupes per sale).
   * Live only, and a failure here never changes what happened to the sale.
   */
  private async tellOwners(
    operation: IntegrationOperation,
    reason: BlockReason,
  ): Promise<void> {
    if (operation.environment !== 'live') return;
    try {
      const waiting = await this.operations.listNeedingAttention(
        operation.tenantId,
        'live',
        100,
      );
      const { snapshot } = operation;
      this.bus?.publishBestEffort(
        accountNotice(operation.tenantId, {
          kind: 'integration-sale-needs-attention',
          operationId: operation.id,
          connectionId: operation.connectionId,
          provider: operation.provider,
          amountCents: snapshot.amountCents,
          paidAt: snapshot.paidAt ?? snapshot.occurredAt,
          buyerName: snapshot.customer?.name ?? null,
          reason,
          pendingCount: Math.max(
            waiting.length,
            waiting.some((row) => row.id === operation.id) ? 0 : 1,
          ),
        }),
      );
    } catch (error) {
      this.logger.warn({
        event: 'integration_notice_failed',
        operationId: operation.id,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /** The references of this sale that its connector says identify the customer. */
  private customerRefs(operation: IntegrationOperation) {
    const kinds = this.registry?.has(operation.provider)
      ? this.registry.get(operation.provider).customerRefs
      : undefined;
    return customerRefsOf(operation.snapshot.externalRefs, kinds);
  }

  private memoryScope(operation: IntegrationOperation): CustomerMemoryScope {
    return {
      tenantId: operation.tenantId,
      connectionId: operation.connectionId,
      environment: operation.environment,
    };
  }

  /**
   * A sale without a document, completed from what the workspace already confirmed: first the
   * customer last confirmed for the same subscription (unless this sale's e-mail says it is
   * someone else), then the one saved customer that has the sale's e-mail. Anything doubtful
   * (no match, several matches, a failing lookup) leaves the sale waiting, as it always did.
   */
  private async rememberedCustomer(
    operation: IntegrationOperation,
  ): Promise<
    | { kind: 'none' }
    | { kind: 'mismatch' }
    | { kind: 'found'; snapshot: IntegrationOperation['snapshot'] }
  > {
    const { snapshot } = operation;
    const customer = snapshot.customer;
    // A document the platform masked is not "missing": leave it to the client, as before.
    if (customer?.taxIdMasked) return { kind: 'none' };
    const saleEmail = normalizeEmail(customer?.email);
    const base = {
      name: customer?.name ?? null,
      email: customer?.email ?? null,
      taxId: null as string | null,
      taxIdMasked: false,
    };
    const found = (taxId: string, saved: KnownCustomer | null) => ({
      kind: 'found' as const,
      snapshot: {
        ...snapshot,
        customer: {
          ...(saved
            ? completeFromSaved({ ...base, taxId }, saved)
            : { ...base, taxId }),
          taxId,
        },
      },
    });
    try {
      const refs = this.customerRefs(operation);
      if (this.memory && refs.length > 0) {
        const remembered = await this.memory.find(
          this.memoryScope(operation),
          refs,
        );
        const documents = new Set(remembered.map((entry) => entry.taxId));
        // References pointing to different people: nobody can say who paid.
        if (documents.size > 1) return { kind: 'none' };
        if (documents.size === 1) {
          const [entry] = remembered;
          const saved = await this.savedCustomers?.find(
            operation.tenantId,
            operation.environment,
            entry.taxId,
          );
          const knownEmails = [entry.email, saved?.email]
            .map(normalizeEmail)
            .filter((email): email is string => email !== null);
          if (
            saleEmail &&
            knownEmails.length > 0 &&
            !knownEmails.includes(saleEmail)
          )
            return { kind: 'mismatch' };
          return found(entry.taxId, saved ?? null);
        }
      }
      if (saleEmail && this.savedCustomers) {
        const matches = await this.savedCustomers.findByEmail(
          operation.tenantId,
          operation.environment,
          saleEmail,
        );
        const [only] = matches;
        const taxId = only?.taxId ? parseCustomerTaxId(only.taxId) : null;
        if (matches.length === 1 && taxId) return found(taxId.value, only);
      }
    } catch (error) {
      this.logger.warn({
        event: 'customer_memory_lookup_failed',
        operationId: operation.id,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
    return { kind: 'none' };
  }

  /**
   * The sale left with this customer: from now on the same subscription is that customer,
   * and the sales of it that stopped for the document are looked at again. The last
   * confirmation wins. Never changes what happened to the sale.
   */
  private async rememberCustomer(
    operation: IntegrationOperation,
    frozen: IntegrationOperation,
  ): Promise<void> {
    if (!this.memory) return;
    try {
      const refs = this.customerRefs(operation);
      const issued = (
        frozen.emissionRequest as {
          customer?: { taxId?: string; email?: string };
        } | null
      )?.customer;
      const taxId = issued?.taxId ? parseCustomerTaxId(issued.taxId) : null;
      if (refs.length === 0 || !taxId) return;
      const changed = await this.memory.remember(
        this.memoryScope(operation),
        refs,
        { taxId: taxId.value, email: issued?.email ?? null },
      );
      for (const ref of changed) {
        const waiting = await this.operations.listWaitingForCustomer({
          tenantId: operation.tenantId,
          connectionId: operation.connectionId,
          ref: ref.kind,
          value: ref.value,
          limit: 50,
        });
        for (const other of waiting.filter((o) => o.id !== operation.id)) {
          try {
            await this.run(other);
          } catch (error) {
            this.logger.warn({
              event: 'customer_memory_reevaluation_failed',
              operationId: other.id,
              error: error instanceof Error ? error.name : 'unknown',
            });
          }
        }
      }
    } catch (error) {
      this.logger.warn({
        event: 'customer_memory_save_failed',
        operationId: operation.id,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /**
   * A buyer the workspace already knows (same CPF/CNPJ) fills what the platform left out, such
   * as the e-mail. A failed lookup never holds the sale back.
   */
  private async withSavedCustomer(
    operation: IntegrationOperation,
  ): Promise<IntegrationOperation['snapshot']> {
    const { snapshot } = operation;
    const customer = snapshot.customer;
    if (!this.savedCustomers || !customer?.taxId || customer.taxIdMasked)
      return snapshot;
    try {
      const saved = await this.savedCustomers.find(
        operation.tenantId,
        operation.environment,
        customer.taxId,
      );
      return saved
        ? { ...snapshot, customer: completeFromSaved(customer, saved) }
        : snapshot;
    } catch (error) {
      this.logger.warn({
        event: 'saved_customer_lookup_failed',
        operationId: operation.id,
        error: error instanceof Error ? error.name : 'unknown',
      });
      return snapshot;
    }
  }
}
