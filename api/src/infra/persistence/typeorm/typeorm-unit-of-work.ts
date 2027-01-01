import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  type AfterCommitCallback,
  UnitOfWorkPort,
} from '@/infra/transactions/unit-of-work.port';
import {
  type TransactionState,
  TypeOrmTransactionContext,
} from './typeorm-transaction-context';
import { observeTypeOrmTransaction } from './typeorm-telemetry';

@Injectable()
export class TypeOrmUnitOfWork implements UnitOfWorkPort {
  private readonly logger = new Logger(TypeOrmUnitOfWork.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly transactionContext: TypeOrmTransactionContext,
  ) {}

  execute<T>(work: () => Promise<T>): Promise<T> {
    return this.run(work);
  }

  async afterCommit(callback: AfterCommitCallback): Promise<void> {
    if (this.transactionContext.registerAfterCommit(callback)) return;
    await this.transactionContext.runDetached(callback);
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    const existingManager = this.transactionContext.getManager();
    if (existingManager) return work();

    let state: TransactionState | undefined;
    let result: T;
    try {
      result = await this.runOwnTransaction(work, (opened) => {
        state = opened;
      });
    } catch (error) {
      if (state) await this.transactionContext.settle(state, false);
      throw error;
    }
    // The connection is back in the pool here: callbacks take their own.
    if (state) await this.transactionContext.settle(state, true);
    return result;
  }

  private runOwnTransaction<T>(
    work: () => Promise<T>,
    onOpen: (state: TransactionState) => void,
  ): Promise<T> {
    return observeTypeOrmTransaction(async (transaction) => {
      const queryRunner = this.dataSource.createQueryRunner();
      try {
        await queryRunner.connect();
        await queryRunner.startTransaction();
        const state = this.transactionContext.begin(queryRunner.manager);
        onOpen(state);
        const result = await this.transactionContext.runIn(state, work);
        await queryRunner.commitTransaction();
        transaction.committed();
        return result;
      } catch (error) {
        if (!queryRunner.isReleased && queryRunner.isTransactionActive) {
          try {
            await queryRunner.rollbackTransaction();
            transaction.rolledBack();
          } catch (rollbackError) {
            transaction.rollbackFailed(rollbackError);
            this.logger.error({
              event: 'typeorm_unit_of_work_rollback_failed',
              error:
                rollbackError instanceof Error
                  ? rollbackError.message
                  : String(rollbackError),
              stack:
                rollbackError instanceof Error
                  ? rollbackError.stack
                  : undefined,
            });
          }
        }
        throw error;
      } finally {
        if (!queryRunner.isReleased) {
          await queryRunner.release();
        }
      }
    });
  }
}
