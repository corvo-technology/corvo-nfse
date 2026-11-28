export interface PaymentOpsAlertInput {
  /** Short subject line, e.g. "Pagamento com valor diferente". */
  title: string;
  /** What happened and what to do, in plain Portuguese. */
  explanation: string;
  /** Label/value lines: tenant, payment, amounts. */
  rows: Array<[string, string]>;
}

/** Tells the platform operator about a payment that needs a person (best-effort, never throws). */
export abstract class PaymentOpsAlert {
  abstract notify(alert: PaymentOpsAlertInput): Promise<void>;
}
