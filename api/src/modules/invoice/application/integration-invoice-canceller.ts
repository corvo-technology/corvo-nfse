import { Inject, Injectable } from '@nestjs/common';
import {
  InvoiceCancellationPort,
  type CancelInvoiceCommand,
  type CancelInvoiceResult,
  type CancelBeforeIssueCommand,
  type CancelBeforeIssueResult,
  type ScheduledInvoiceState,
} from '@/modules/integrations/domain/invoice-cancellation.port';
import {
  InvalidCancellationReasonError,
  InvoiceNotCancellableError,
  InvoiceNotFoundError,
} from '../domain/errors';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '../domain/invoice.repository';
import { neverWentOut } from '../domain/invoice';
import { InvoiceService } from './invoice.service';

@Injectable()
export class IntegrationInvoiceCanceller extends InvoiceCancellationPort {
  constructor(
    private readonly invoices: InvoiceService,
    @Inject(INVOICE_REPOSITORY)
    private readonly invoiceRepo: IInvoiceRepository,
  ) {
    super();
  }

  async cancelBeforeIssue(
    command: CancelBeforeIssueCommand,
  ): Promise<CancelBeforeIssueResult> {
    const id =
      command.invoiceId ??
      (
        await this.invoiceRepo.findByIdempotencyKey(
          command.idempotencyKey!,
          command.tenantId,
          command.environment,
        )
      )?.id;
    // No invoice was ever created under the key.
    if (!id) return 'not_issued';
    return (await this.invoices.cancelScheduledBeforeIssue(
      id,
      command.tenantId,
      command.environment,
      { reason: 'other', description: 'Cancelado por reembolso' },
    ))
      ? 'not_issued'
      : 'started';
  }

  async scheduledStates(
    tenantId: string,
    environment: CancelInvoiceCommand['environment'],
    invoiceIds: string[],
  ): Promise<Map<string, ScheduledInvoiceState>> {
    const found = await Promise.all(
      invoiceIds.map((id) =>
        this.invoiceRepo.findByIdAndTenantId(id, tenantId, environment),
      ),
    );
    const states = new Map<string, ScheduledInvoiceState>();
    for (const invoice of found) {
      if (!invoice) continue;
      const { scheduledFor } = invoice.toSnapshot();
      states.set(invoice.id, {
        waitingUntil:
          invoice.status === 'queued' ? (scheduledFor ?? null) : null,
        notIssued: invoice.status === 'cancelled' && neverWentOut(invoice),
      });
    }
    return states;
  }

  async cancel(command: CancelInvoiceCommand): Promise<CancelInvoiceResult> {
    try {
      await this.invoices.cancel(
        command.invoiceId,
        command.tenantId,
        command.environment,
        { reason: 'other', description: command.description },
      );
      return { ok: true };
    } catch (error) {
      if (
        error instanceof InvoiceNotCancellableError ||
        error instanceof InvalidCancellationReasonError ||
        error instanceof InvoiceNotFoundError
      )
        return { ok: false, message: error.message };
      throw error;
    }
  }
}
