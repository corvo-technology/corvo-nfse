/* eslint-disable @typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-return */
import { DataSource, EntityManager } from 'typeorm';
import { getDatabaseScope, runWithTenant } from './tenant-context.storage';
import { TypeOrmTransactionContext } from './typeorm-transaction-context';
import { TypeOrmUnitOfWork } from './typeorm-unit-of-work';

describe('TypeOrmUnitOfWork', () => {
  function createService() {
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      commitTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      manager: {} as EntityManager,
      isReleased: false,
      isTransactionActive: false,
    };
    const dataSource = {
      createQueryRunner: jest.fn().mockReturnValue(queryRunner),
    } as unknown as jest.Mocked<DataSource>;
    const transactionContext = new TypeOrmTransactionContext();
    jest.spyOn(transactionContext, 'getManager');
    const unitOfWork = new TypeOrmUnitOfWork(dataSource, transactionContext);
    return {
      unitOfWork,
      dataSource,
      transactionContext:
        transactionContext as jest.Mocked<TypeOrmTransactionContext>,
      queryRunner,
    };
  }

  it('wraps work in a database transaction', async () => {
    const { unitOfWork, queryRunner, transactionContext } = createService();
    transactionContext.getManager.mockReturnValue(undefined);

    await expect(unitOfWork.execute(async () => 'ok')).resolves.toBe('ok');

    expect(queryRunner.connect).toHaveBeenCalledTimes(1);
    expect(queryRunner.startTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.rollbackTransaction).not.toHaveBeenCalled();
    expect(queryRunner.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back when work fails', async () => {
    const { unitOfWork, queryRunner, transactionContext } = createService();
    transactionContext.getManager.mockReturnValue(undefined);
    queryRunner.isTransactionActive = true;

    await expect(
      unitOfWork.execute(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(queryRunner.connect).toHaveBeenCalledTimes(1);
    expect(queryRunner.startTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.release).toHaveBeenCalledTimes(1);
  });

  it('does not roll back or release when work fails after the runner is released', async () => {
    const { unitOfWork, queryRunner, transactionContext } = createService();
    transactionContext.getManager.mockReturnValue(undefined);
    queryRunner.isTransactionActive = true;

    await expect(
      unitOfWork.execute(async () => {
        queryRunner.isReleased = true;
        throw new Error('original failure');
      }),
    ).rejects.toThrow('original failure');

    expect(queryRunner.commitTransaction).not.toHaveBeenCalled();
    expect(queryRunner.rollbackTransaction).not.toHaveBeenCalled();
    expect(queryRunner.release).not.toHaveBeenCalled();
  });

  it('preserves the original error when rollback fails', async () => {
    const { unitOfWork, queryRunner, transactionContext } = createService();
    transactionContext.getManager.mockReturnValue(undefined);
    queryRunner.isTransactionActive = true;
    queryRunner.rollbackTransaction.mockRejectedValue(
      new Error('rollback failed'),
    );

    await expect(
      unitOfWork.execute(async () => {
        throw new Error('original failure');
      }),
    ).rejects.toThrow('original failure');

    expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.release).toHaveBeenCalledTimes(1);
  });

  it('releases the runner when connect fails', async () => {
    const { unitOfWork, queryRunner, transactionContext } = createService();
    transactionContext.getManager.mockReturnValue(undefined);
    queryRunner.connect.mockRejectedValue(new Error('connect failed'));

    await expect(unitOfWork.execute(async () => 'unused')).rejects.toThrow(
      'connect failed',
    );

    expect(queryRunner.startTransaction).not.toHaveBeenCalled();
    expect(queryRunner.release).toHaveBeenCalledTimes(1);
  });

  it('releases the runner when starting the transaction fails', async () => {
    const { unitOfWork, queryRunner, transactionContext } = createService();
    transactionContext.getManager.mockReturnValue(undefined);
    queryRunner.startTransaction.mockRejectedValue(new Error('start failed'));

    await expect(unitOfWork.execute(async () => 'unused')).rejects.toThrow(
      'start failed',
    );

    expect(queryRunner.release).toHaveBeenCalledTimes(1);
  });

  describe('afterCommit', () => {
    const tenant = '11111111-1111-4111-8111-111111111111';

    it('runs right away, awaited, when there is no transaction', async () => {
      const { unitOfWork, queryRunner } = createService();
      const order: string[] = [];
      await unitOfWork.afterCommit(async () => {
        await Promise.resolve();
        order.push('callback');
      });
      order.push('after');
      expect(order).toEqual(['callback', 'after']);
      expect(queryRunner.startTransaction).not.toHaveBeenCalled();
    });

    it('waits for the outermost commit, and runs outside the transaction', async () => {
      const { unitOfWork, queryRunner, transactionContext } = createService();
      const order: string[] = [];
      queryRunner.commitTransaction.mockImplementation(async () => {
        order.push('commit');
      });
      queryRunner.release.mockImplementation(() => {
        queryRunner.isReleased = true;
        order.push('release');
      });
      let managerSeen: EntityManager | undefined | null = null;
      await unitOfWork.execute(async () => {
        // Nested unit of work: only participates in the outer transaction.
        await unitOfWork.execute(async () => {
          await unitOfWork.afterCommit(() => {
            order.push('callback');
            managerSeen = transactionContext.getManager();
          });
          order.push('nested-done');
        });
        order.push('outer-done');
      });
      expect(order).toEqual([
        'nested-done',
        'outer-done',
        'commit',
        'release',
        'callback',
      ]);
      expect(managerSeen).toBeUndefined();
    });

    it('keeps the tenant scope the callback was registered in', async () => {
      const { unitOfWork } = createService();
      let seen: unknown;
      await runWithTenant(tenant, () =>
        unitOfWork.execute(async () => {
          await unitOfWork.afterCommit(() => {
            seen = getDatabaseScope();
          });
        }),
      );
      expect(seen).toEqual({ tenantId: tenant, authUserId: undefined });
    });

    it('drops the callbacks when the outer transaction rolls back', async () => {
      const { unitOfWork, queryRunner } = createService();
      queryRunner.isTransactionActive = true;
      const callback = jest.fn();
      await expect(
        unitOfWork.execute(async () => {
          await unitOfWork.execute(() => unitOfWork.afterCommit(callback));
          throw new Error('abort');
        }),
      ).rejects.toThrow('abort');
      expect(callback).not.toHaveBeenCalled();
    });

    it('drops the callbacks when the commit itself fails', async () => {
      const { unitOfWork, queryRunner } = createService();
      queryRunner.commitTransaction.mockRejectedValue(new Error('no commit'));
      const callback = jest.fn();
      await expect(
        unitOfWork.execute(() => unitOfWork.afterCommit(callback)),
      ).rejects.toThrow('no commit');
      expect(callback).not.toHaveBeenCalled();
    });

    it('runs in registration order, and a failing callback neither stops the others nor the caller', async () => {
      const { unitOfWork } = createService();
      const order: string[] = [];
      const result = await unitOfWork.execute(async () => {
        await unitOfWork.afterCommit(() => {
          order.push('first');
        });
        await unitOfWork.afterCommit(() => {
          throw new Error('callback boom');
        });
        await unitOfWork.afterCommit(async () => {
          order.push('third');
        });
        return 'done';
      });
      expect(result).toBe('done');
      expect(order).toEqual(['first', 'third']);
    });

    it('does not keep callbacks across transactions or leave late ones stuck', async () => {
      const { unitOfWork } = createService();
      const first = jest.fn();
      const late = jest.fn();
      let escaped: Promise<void> | undefined;
      await unitOfWork.execute(async () => {
        await unitOfWork.afterCommit(first);
        escaped = new Promise((resolve) =>
          setTimeout(() => resolve(unitOfWork.afterCommit(late)), 5),
        );
      });
      await escaped;
      // Registered after the commit, from the transaction's leftover async context.
      expect(first).toHaveBeenCalledTimes(1);
      expect(late).toHaveBeenCalledTimes(1);
      await unitOfWork.execute(async () => undefined);
      expect(first).toHaveBeenCalledTimes(1);
    });
  });
});
