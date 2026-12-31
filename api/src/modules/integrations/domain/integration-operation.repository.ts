import type {
  NormalizedCustomer,
  NormalizedOperation,
  NoteType,
  ProductOverride,
} from './connector';
import type {
  BlockReason,
  FiscalStatus,
  IntegrationOperation,
} from './integration-operation';

export interface FrozenEmission {
  /** Null on a product invoice of a connection without a matching rule. */
  ruleId: string | null;
  request: Record<string, unknown>;
  requestHash: string;
  idempotencyKey: string;
}

export abstract class IIntegrationOperationRepository {
  /** Atomic upsert by operation key; the commercial state only moves forward. */
  abstract upsertFromNormalized(input: {
    tenantId: string;
    connectionId: string;
    provider: string;
    environment: 'test' | 'live';
    externalAccountId: string;
    /** Kept only when the sale is new. */
    noteType?: NoteType;
    normalized: NormalizedOperation;
  }): Promise<IntegrationOperation>;
  /** The sale of this connection that got this invoice. */
  abstract findByInvoiceId(
    invoiceId: string,
    tenantId: string,
  ): Promise<IntegrationOperation | null>;
  /** The items of the recent sales of a connection, newest first (no buyer data). */
  abstract listSoldItems(
    connectionId: string,
    tenantId: string,
    limit: number,
  ): Promise<NormalizedOperation['items']>;
  abstract findById(
    id: string,
    tenantId: string,
  ): Promise<IntegrationOperation | null>;
  /** The sale of this connection whose `externalRefs[ref]` equals `value`, if any. */
  abstract findByExternalRef(input: {
    tenantId: string;
    connectionId: string;
    ref: string;
    value: string;
  }): Promise<IntegrationOperation | null>;
  /**
   * Sales of the connection that wait only for the customer's document (no invoice, no frozen
   * request) and carry this external reference. Oldest first.
   */
  abstract listWaitingForCustomer(input: {
    tenantId: string;
    connectionId: string;
    ref: string;
    value: string;
    limit: number;
  }): Promise<IntegrationOperation[]>;
  abstract listByConnection(
    connectionId: string,
    tenantId: string,
    limit: number,
  ): Promise<IntegrationOperation[]>;
  /** Stores the emission request once; later calls keep the first. Returns the stored operation. */
  abstract freezeEmission(
    id: string,
    tenantId: string,
    emission: FrozenEmission,
  ): Promise<IntegrationOperation>;
  /**
   * Drops the frozen request so the next attempt plans again. Only for
   * failures that happened before any invoice was created under the key.
   */
  abstract unfreezeEmission(id: string, tenantId: string): Promise<void>;
  abstract setFiscal(
    id: string,
    tenantId: string,
    status: FiscalStatus,
    blockReason: BlockReason | null,
    invoiceId?: string,
  ): Promise<void>;
  /** Sales of the workspace waiting for the client (no invoice yet), newest first. */
  abstract listNeedingAttention(
    tenantId: string,
    environment: 'test' | 'live',
    limit: number,
  ): Promise<IntegrationOperation[]>;
  /**
   * What the client typed to complete the sale. Only while the request is not
   * frozen and the sale has no invoice; returns null otherwise.
   */
  abstract applyResolution(
    id: string,
    tenantId: string,
    resolution: {
      customer?: NormalizedCustomer;
      service?: { code?: string; description?: string };
      sendEmail?: boolean;
      productOverride?: ProductOverride;
    },
  ): Promise<IntegrationOperation | null>;
  /** Only while the request is not frozen; returns null otherwise. */
  abstract updateCustomer(
    id: string,
    tenantId: string,
    customer: NormalizedCustomer,
  ): Promise<IntegrationOperation | null>;
}
