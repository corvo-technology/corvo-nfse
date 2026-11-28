import type { NewOutboxMessage, OutboxMessage } from './outbox-message';
export interface IOutboxRepository {
  oldestPendingAvailableAt(now: Date): Promise<Date | null>; // system scope
  insert(message: NewOutboxMessage): Promise<boolean>; // false = dedupe hit
  claimBatch(
    now: Date,
    limit: number,
    leaseUntil: Date,
  ): Promise<OutboxMessage[]>; // system scope
  complete(
    id: string,
    tenantId: string,
    at: Date,
    attempt: number,
  ): Promise<boolean>;
  release(
    id: string,
    tenantId: string,
    error: string,
    nextAvailableAt: Date,
    at: Date,
    attempt: number,
  ): Promise<boolean>;
  /**
   * Gives a second life to the messages of invoices left `queued` for longer than `window.olderThan`
   * but not longer than `window.newerThan` allows, whose messages are finished (dead or completed)
   * and none is waiting: sets them pending again. Returns how many invoices were revived.
   * Scheduled invoices keep a pending message and are never due early, so never match.
   */
  reviveStalledInvoices(
    tenantId: string,
    window: StalledWindow,
    limit: number,
  ): Promise<number>;
  /** Ids of invoices `queued` since before `queuedBefore` with no message waiting or running. */
  findAbandonedInvoiceIds(
    tenantId: string,
    queuedBefore: Date,
    limit: number,
  ): Promise<string[]>;
  markDead(
    id: string,
    tenantId: string,
    error: string,
    at: Date,
    attempt: number,
  ): Promise<boolean>;
}
/** Queued for longer than `olderThan` (since the moment it was due) and at most back to `newerThan`. */
export interface StalledWindow {
  olderThan: Date;
  newerThan: Date;
}
export const OUTBOX_REPOSITORY = 'OUTBOX_REPOSITORY';
