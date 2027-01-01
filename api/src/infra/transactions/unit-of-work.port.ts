import { Logger } from '@nestjs/common';

export type AfterCommitCallback = () => void | Promise<void>;

export abstract class UnitOfWorkPort {
  abstract execute<T>(work: () => Promise<T>): Promise<T>;

  /**
   * Runs `callback` only after the OUTERMOST transaction in progress has committed, outside it
   * (no transaction in context, same tenant scope it was registered in). A rollback drops it.
   * Without a transaction it runs right away (and is awaited). Callbacks run in registration
   * order; a failing one is logged and never reaches the caller or the other callbacks.
   */
  abstract afterCommit(callback: AfterCommitCallback): Promise<void>;
}

export class ImmediateUnitOfWork implements UnitOfWorkPort {
  private readonly logger = new Logger(ImmediateUnitOfWork.name);

  execute<T>(work: () => Promise<T>): Promise<T> {
    return work();
  }

  async afterCommit(callback: AfterCommitCallback): Promise<void> {
    try {
      await callback();
    } catch (error) {
      this.logger.error({
        event: 'after_commit_callback_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
