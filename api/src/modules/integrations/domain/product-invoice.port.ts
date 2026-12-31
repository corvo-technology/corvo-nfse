import type { NfeInput } from '@/modules/nfe/domain/nfe-input';
import type { IntegrationEnvironment } from './connector';
import type {
  CancelInvoiceCommand,
  CancelInvoiceResult,
} from './invoice-cancellation.port';

export interface IssueProductInvoiceCommand {
  tenantId: string;
  environment: IntegrationEnvironment;
  request: NfeInput;
  idempotencyKey: string;
}

/** Why an NF-e was not accepted. Nothing was created under the key, except on `key_reused`. */
export class ProductInvoiceRefused extends Error {
  constructor(
    readonly reason: 'invalid' | 'company' | 'quota' | 'key_reused',
    /** Field names and fixed texts only: never the buyer's data. */
    message: string,
  ) {
    super(message);
    this.name = 'ProductInvoiceRefused';
  }
}

/** The only way the integrations module asks for an NF-e, the same one `POST /v1/invoices` uses. */
export abstract class ProductInvoicePort {
  /** A repeated call with the same key and request returns the existing NF-e. */
  abstract issue(
    command: IssueProductInvoiceCommand,
  ): Promise<{ invoiceId: string }>;
  /** The NF-e an earlier attempt may have created without getting to record it. */
  abstract findByIdempotencyKey(
    tenantId: string,
    environment: IntegrationEnvironment,
    idempotencyKey: string,
  ): Promise<string | null>;
  /** Idempotent; the legal window is the SEFAZ's to judge. */
  abstract cancel(command: CancelInvoiceCommand): Promise<CancelInvoiceResult>;
}
