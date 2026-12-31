import {
  InvoiceCancellationPort,
  type CancelInvoiceCommand,
  type CancelInvoiceResult,
  type CancelBeforeIssueCommand,
  type CancelBeforeIssueResult,
  type ScheduledInvoiceState,
} from '../domain/invoice-cancellation.port';

/** Records the cancellations asked for and answers with a configurable result. */
export class FakeCancellation extends InvoiceCancellationPort {
  calls: CancelInvoiceCommand[] = [];
  result: CancelInvoiceResult = { ok: true };
  cancel(command: CancelInvoiceCommand) {
    this.calls.push(command);
    return Promise.resolve(this.result);
  }

  beforeIssueCalls: CancelBeforeIssueCommand[] = [];
  beforeIssueResult: CancelBeforeIssueResult = 'not_issued';
  cancelBeforeIssue(command: CancelBeforeIssueCommand) {
    this.beforeIssueCalls.push(command);
    return Promise.resolve(this.beforeIssueResult);
  }

  states = new Map<string, ScheduledInvoiceState>();
  scheduledStates() {
    return Promise.resolve(this.states);
  }
}
