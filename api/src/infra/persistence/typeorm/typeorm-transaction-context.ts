import { Injectable, Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EntityManager } from 'typeorm';
import {
  getDatabaseScope,
  runWithDatabaseScope,
  type DatabaseScope,
} from './tenant-context.storage';

export type AfterCommitCallback = () => void | Promise<void>;

interface PendingCallback {
  callback: AfterCommitCallback;
  /** The tenant/auth/system scope that was active when the callback was registered. */
  scope: DatabaseScope | undefined;
}

/** What one (outermost) transaction carries: its manager and what must run once it has committed. */
export class TransactionState {
  status: 'open' | 'committed' | 'rolledBack' = 'open';
  callbacks: PendingCallback[] = [];

  constructor(readonly manager: EntityManager) {}
}

@Injectable()
export class TypeOrmTransactionContext {
  private readonly logger = new Logger(TypeOrmTransactionContext.name);
  private readonly storage = new AsyncLocalStorage<TransactionState>();

  getManager(): EntityManager | undefined {
    return this.storage.getStore()?.manager;
  }

  /** Opens the state of a transaction; pair it with {@link runIn} and {@link settle}. */
  begin(manager: EntityManager): TransactionState {
    return new TransactionState(manager);
  }

  runIn<T>(state: TransactionState, work: () => Promise<T>): Promise<T> {
    return this.storage.run(state, work);
  }

  /**
   * Runs `work` with `manager` in context. Whoever calls this owns the commit and nobody settles
   * the state, so prefer {@link runTransaction} when callbacks may be registered inside.
   */
  run<T>(manager: EntityManager, work: () => Promise<T>): Promise<T> {
    return this.runIn(this.begin(manager), work);
  }

  /**
   * Opens a transaction through `open` (which commits when its body returns and rolls back when it
   * throws), runs `work` inside it and then settles the callbacks registered meanwhile.
   */
  async runTransaction<T>(
    open: (body: (manager: EntityManager) => Promise<T>) => Promise<T>,
    work: () => Promise<T>,
  ): Promise<T> {
    let state: TransactionState | undefined;
    let result: T;
    try {
      result = await open((manager) => {
        state = this.begin(manager);
        return this.runIn(state, work);
      });
    } catch (error) {
      if (state) await this.settle(state, false);
      throw error;
    }
    if (state) await this.settle(state, true);
    return result;
  }

  /**
   * Registers a callback for after the commit of the outermost transaction in context.
   * Returns false when there is none (the caller then runs it right away).
   */
  registerAfterCommit(callback: AfterCommitCallback): boolean {
    const state = this.storage.getStore();
    if (!state) return false;
    if (state.status === 'rolledBack') return true; // discarded: the work never happened
    if (state.status === 'committed') return false; // too late to wait: nothing will flush it
    state.callbacks.push({ callback, scope: getDatabaseScope() });
    return true;
  }

  /**
   * Ends the state. On commit the callbacks run in order, outside the transaction (no manager in
   * context, so repositories take a fresh connection) and with the scope they were registered in.
   * On rollback they are dropped. Failures are logged and never propagate.
   */
  async settle(state: TransactionState, committed: boolean): Promise<void> {
    if (state.status !== 'open') return;
    state.status = committed ? 'committed' : 'rolledBack';
    const pending = state.callbacks;
    state.callbacks = [];
    if (!committed) return;
    // Starts a context without a transaction, whatever the caller's async context still holds.
    await this.storage.exit(async () => {
      for (const { callback, scope } of pending)
        await this.runCallback(callback, scope);
    });
  }

  /** Runs one callback with no transaction in context, swallowing (and logging) its failure. */
  async runDetached(
    callback: AfterCommitCallback,
    scope: DatabaseScope | undefined = getDatabaseScope(),
  ): Promise<void> {
    await this.storage.exit(() => this.runCallback(callback, scope));
  }

  private async runCallback(
    callback: AfterCommitCallback,
    scope: DatabaseScope | undefined,
  ): Promise<void> {
    try {
      await runWithDatabaseScope(scope, async () => callback());
    } catch (error) {
      this.logger.error({
        event: 'after_commit_callback_failed',
        tenantId: scope?.tenantId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    }
  }
}
