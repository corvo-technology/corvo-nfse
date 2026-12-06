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
import { planEmission } from '../domain/emission-planner';
import type {
  BlockReason,
  IntegrationOperation,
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
      const plan = planEmission({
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
        operation: {
          snapshot: await this.withSavedCustomer(operation),
          commercialState: operation.commercialState,
        },
        rules,
      });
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
    await this.events.resolveAttention(id, tenantId);
    return { state: 'processed', operationId: id };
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
