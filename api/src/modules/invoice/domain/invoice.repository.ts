import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import type { InvoiceEvent } from './invoice-event';
import { Invoice } from './invoice';
import { InvoiceStatus } from './invoice-status';
import { LastEmailStatus } from './invoice';
import type { CancellationReasonCode } from './cancellation-reason';
import type { PortalFlag } from './portal-flag';

import type { InvoiceOrigin } from './invoice-origin';

export interface ListInvoicesFilters {
  environment?: ExecutionEnvironment;
  companyId?: string;
  status?: InvoiceStatus;
  from?: Date;
  to?: Date;
  externalId?: string;
  /** CPF/CNPJ digits of the customer snapshot. */
  customerTaxId?: string;
  /** Where the invoice came from; see `originOf`. */
  origin?: InvoiceOrigin;
}

/** A cancellation requested while the invoice is being issued. */
export interface CancellationIntent {
  code: CancellationReasonCode;
  description: string | null;
  requestedAt: Date;
}

export interface SaveInvoiceOptions {
  /**
   * Leaves cancellation_reason, cancellation_description and
   * cancellation_requested_at untouched, so a stale in-memory copy cannot erase
   * an intent registered concurrently.
   */
  preserveCancellationRequest?: boolean;
}

/** What a recovery sweep needs to queue work: the environment picks the live or the test queue. */
export interface InvoiceWorkRef {
  id: string;
  tenantId: string;
  companyId: string;
  environment: ExecutionEnvironment;
  /** Only for manual review rows: when the invoice last entered manual review (null: unknown). */
  reviewSince?: Date | null;
}

/** The little a list needs to say whether an invoice is waiting or never went out. */
export interface InvoiceScheduleState {
  id: string;
  status: InvoiceStatus;
  scheduledFor: Date | null;
  authorizedAt: Date | null;
}

export interface IInvoiceRepository {
  /** Invoices of the tenant still waiting in the queue (status `queued`) in this environment. */
  countQueued(
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<number>;
  /** True when the company already has a note registered at the government in this environment. */
  hasIssuedNote(
    companyId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<boolean>;
  /** True when a substitute NFS-e (one with an access key) replaces this invoice. */
  hasSubstitute(originalId: string, tenantId: string): Promise<boolean>;
  /**
   * Whether another invoice, of any workspace, already holds this NFS-e. Workspaces may share a
   * CNPJ, and a note that belongs to one of them is never accepted by another.
   */
  isAccessKeyHeldByAnother(
    accessKey: string,
    invoiceId: string,
  ): Promise<boolean>;
  findByAccessKeyAndTenantId(
    accessKey: string,
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<Invoice | null>;
  listPage(
    tenantId: string,
    filters: ListInvoicesFilters,
    options: CursorQuery,
  ): Promise<CursorPage<Invoice>>;
  /**
   * `forUpdate` locks the row (SELECT ... FOR UPDATE) until the surrounding
   * transaction ends; it must run inside one.
   */
  findByIdAndTenantId(
    id: string,
    tenantId: string,
    environment?: ExecutionEnvironment,
    options?: { forUpdate?: boolean },
  ): Promise<Invoice | null>;
  /**
   * One query for a whole list. Ids of another workspace or environment, and unknown ones,
   * are left out. An empty list reads nothing.
   */
  findScheduleStates(
    ids: string[],
    tenantId: string,
    environment: ExecutionEnvironment,
  ): Promise<InvoiceScheduleState[]>;
  findByIdempotencyKey(
    key: string,
    tenantId: string,
    environment?: ExecutionEnvironment,
  ): Promise<Invoice | null>;
  findByTenantId(
    tenantId: string,
    filters?: ListInvoicesFilters,
    limit?: number,
    cursor?: string,
  ): Promise<Invoice[]>;
  insert(invoice: Invoice, tenantId: string): Promise<void>;
  findPendingReconciliation(
    tenantId: string,
    olderThan: Date,
    limit: number,
  ): Promise<InvoiceWorkRef[]>;
  /**
   * Invoices parked in manual review, in no fixed order, each with the time it entered review.
   * `recent` (default): created at or after `since`; `old`: created before it.
   */
  findManualReview(
    tenantId: string,
    since: Date,
    limit: number,
    age?: 'recent' | 'old',
  ): Promise<InvoiceWorkRef[]>;
  save(
    invoice: Invoice,
    tenantId: string,
    options?: SaveInvoiceOptions,
  ): Promise<Invoice>;
  /**
   * Sets or clears the portal badge. Kept out of `save` on purpose: only the portal event
   * processor writes it, so a stale copy of the invoice can never overwrite it.
   */
  setPortalFlag(
    invoiceId: string,
    tenantId: string,
    flag: PortalFlag | null,
  ): Promise<void>;
  /** Persists only the DPS identity; never overwrites status or other fields. */
  saveDpsInfo(invoice: Invoice): Promise<void>;
  /** Persists only the ids of the certificates that signed the invoice and its cancellation. */
  saveSigningTrace(invoice: Invoice): Promise<void>;
  /**
   * First-write-wins: records the intent only on a `processing` invoice that has
   * none yet. Returns true when this call actually wrote it.
   *
   * Safe against the worker because `transition()` reads the row FOR UPDATE:
   * an intent committed before that read is seen and applied on authorization;
   * one sent after it blocks on the row lock until the transition commits, then
   * re-evaluates `status = 'processing'`, matches no row and returns false, so
   * the caller re-reads the invoice and decides again.
   */
  registerCancellationIntent(
    invoiceId: string,
    tenantId: string,
    intent: CancellationIntent,
  ): Promise<boolean>;
  existsIdempotencyKey(
    key: string,
    tenantId: string,
    excludeId?: string,
  ): Promise<boolean>;
  /**
   * First-write-wins: sets documents_ready_at only if still NULL.
   * Returns true when this call actually filled the column.
   */
  markDocumentsReady(
    invoiceId: string,
    tenantId: string,
    at: Date,
  ): Promise<boolean>;
  updateEmailStatus(
    invoiceId: string,
    tenantId: string,
    status: LastEmailStatus,
    sentAt?: Date,
    onlyIfUnset?: boolean,
  ): Promise<void>;
  /**
   * Finds invoices that were authorized (status authorized, cancelling or
   * cancelled) and still lack documents, older than `olderThan`. The pending
   * automatic-email recovery applies only to still-authorized invoices.
   */
  findAuthorizedWithoutDocuments(
    tenantId: string,
    olderThan: Date,
    limit: number,
    /** Invoices authorized before this are given up on (the sweep stops retrying them). */
    notOlderThan?: Date,
  ): Promise<
    Array<{
      id: string;
      tenantId: string;
      companyId: string;
      /** Decides the doc-prep queue (live or test twin). */
      environment: ExecutionEnvironment;
    }>
  >;
}

export interface IInvoiceEventRepository {
  listPage(
    invoiceId: string,
    tenantId: string,
    options: CursorQuery,
  ): Promise<CursorPage<import('./invoice-event').InvoiceEvent>>;
  save(
    event: import('./invoice-event').InvoiceEvent,
    tenantId: string,
  ): Promise<void>;
  findByInvoiceId(invoiceId: string, tenantId: string): Promise<InvoiceEvent[]>;
  /**
   * Timeline entry of a portal document: a second write of the same invoice and NSU is ignored.
   * Returns true when this call wrote it.
   */
  savePortalEntry(
    event: import('./invoice-event').InvoiceEvent,
    tenantId: string,
  ): Promise<boolean>;
}

export const INVOICE_REPOSITORY = 'INVOICE_REPOSITORY';
export const INVOICE_EVENT_REPOSITORY = 'INVOICE_EVENT_REPOSITORY';
