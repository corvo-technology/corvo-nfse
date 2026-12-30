import type { IntegrationEnvironment } from './connector';

export interface CancelInvoiceCommand {
  tenantId: string;
  environment: IntegrationEnvironment;
  invoiceId: string;
  /** The fiscal reason text; 15 to 255 characters. */
  description: string;
}

/** `ok: false` means the invoice cannot be cancelled as it is; anything unexpected is thrown. */
export type CancelInvoiceResult = { ok: true } | { ok: false; message: string };

/** The only way the integrations module asks for an invoice to be cancelled. */
export abstract class InvoiceCancellationPort {
  /** Idempotent: asking again for an invoice already being cancelled is not an error. */
  abstract cancel(command: CancelInvoiceCommand): Promise<CancelInvoiceResult>;

  /**
   * Cancels a scheduled invoice only while its issuance has not started, deciding on the
   * stored state at the moment of the write. Never asks the government for anything.
   */
  abstract cancelBeforeIssue(
    command: CancelBeforeIssueCommand,
  ): Promise<CancelBeforeIssueResult>;

  /** Keyed by invoice id; unknown ids are left out. */
  abstract scheduledStates(
    tenantId: string,
    environment: IntegrationEnvironment,
    invoiceIds: string[],
  ): Promise<Map<string, ScheduledInvoiceState>>;
}

export interface CancelBeforeIssueCommand {
  tenantId: string;
  environment: IntegrationEnvironment;
  /** The invoice, or the idempotency key of its request when the sale never learned the id. */
  invoiceId?: string;
  idempotencyKey?: string;
}

/**
 * `not_issued`: the scheduled invoice never went out and never will (it was cancelled now or
 * had been discarded before). `started`: it is being issued, already went out or was not scheduled.
 */
export type CancelBeforeIssueResult = 'not_issued' | 'started';

/** Where a scheduled invoice stands. */
export interface ScheduledInvoiceState {
  /** When it goes out, while it still waits; null otherwise. */
  waitingUntil: Date | null;
  /** Discarded before it ever went out. */
  notIssued: boolean;
}
