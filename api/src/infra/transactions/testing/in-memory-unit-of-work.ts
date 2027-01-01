import type { AfterCommitCallback, UnitOfWorkPort } from '../unit-of-work.port';

/**
 * Test double with the semantics of the real unit of work, without a database: nested `execute`
 * only participates, `afterCommit` waits for the outermost one to finish and is dropped when it
 * throws; without a transaction it runs at once. `log` records `commit`/`rollback` as they happen.
 */
export class InMemoryUnitOfWork implements UnitOfWorkPort {
  readonly log: string[] = [];
  private depth = 0;
  private pending: AfterCommitCallback[] = [];

  async execute<T>(work: () => Promise<T>): Promise<T> {
    if (this.depth > 0) return work();
    this.depth = 1;
    let result: T;
    try {
      result = await work();
    } catch (error) {
      this.log.push('rollback');
      this.pending = [];
      throw error;
    } finally {
      this.depth = 0;
    }
    this.log.push('commit');
    const callbacks = this.pending;
    this.pending = [];
    for (const callback of callbacks) await callback();
    return result;
  }

  async afterCommit(callback: AfterCommitCallback): Promise<void> {
    if (this.depth > 0) this.pending.push(callback);
    else await callback();
  }
}
