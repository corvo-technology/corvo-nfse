import type {
  CommercialState,
  NormalizedOperation,
  NoteType,
} from './connector';

const ORDER: Record<Exclude<CommercialState, 'canceled'>, number> = {
  pending: 0,
  paid: 1,
  disputed: 2,
  refunded: 3,
};

/** The commercial state only moves forward; an old "paid" notice cannot undo a refund. */
export function mergeCommercialState(
  current: CommercialState,
  incoming: CommercialState,
): CommercialState {
  if (current === 'canceled') return current;
  if (incoming === 'canceled')
    return current === 'pending' ? incoming : current;
  return ORDER[incoming] > ORDER[current] ? incoming : current;
}

export type FiscalStatus = 'none' | 'blocked' | 'needs_attention' | 'submitted';

export type BlockReason =
  | 'connection_inactive'
  | 'before_active_from'
  | 'refunded'
  | 'disputed'
  | 'not_paid'
  | 'unsupported_currency'
  | 'invalid_amount'
  | 'seller_not_issuer'
  | 'no_rule'
  | 'ambiguous_rule'
  | 'customer_tax_id_missing'
  | 'customer_memory_mismatch'
  | 'refund_after_invoice'
  | 'refunded_before_issue'
  | 'cancel_requested'
  | 'cancel_failed'
  | 'quota_exceeded'
  | 'company_not_ready'
  | 'invoice_rejected'
  | 'ignored_by_user'
  // Product invoice (NF-e) only, one per cause.
  | 'recipient_name_missing'
  | 'recipient_ie_missing'
  | 'recipient_address_missing'
  | 'product_link_missing'
  | 'product_data_missing'
  | 'amount_mismatch'
  | 'ready_to_issue'
  | 'product_invoice_disabled';

export interface IntegrationOperation {
  id: string;
  tenantId: string;
  connectionId: string;
  provider: string;
  environment: 'test' | 'live';
  externalAccountId: string;
  operationKey: string;
  /** Fixed when the sale arrives: changing the connection later never changes it. Left out means `nfse`. */
  noteType?: NoteType;
  commercialState: CommercialState;
  fiscalStatus: FiscalStatus;
  blockReason: BlockReason | null;
  snapshot: NormalizedOperation;
  ruleId: string | null;
  emissionRequest: Record<string, unknown> | null;
  emissionRequestHash: string | null;
  idempotencyKey: string | null;
  invoiceId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** True when the sale asked for its invoice to go out on a later day. */
export function asksForScheduledInvoice(
  operation: Pick<IntegrationOperation, 'emissionRequest'>,
): boolean {
  const options = operation.emissionRequest?.options as
    { type?: unknown } | undefined;
  return options?.type === 'SCHEDULE';
}

/** The snapshot lives in a jsonb column, where dates become ISO strings. */
export function parseSnapshot(
  raw: Record<string, unknown>,
): NormalizedOperation {
  const value = raw as unknown as NormalizedOperation & {
    occurredAt: string | Date;
    paidAt: string | Date | null;
  };
  return {
    ...value,
    occurredAt: new Date(value.occurredAt),
    paidAt: value.paidAt ? new Date(value.paidAt) : null,
  };
}
