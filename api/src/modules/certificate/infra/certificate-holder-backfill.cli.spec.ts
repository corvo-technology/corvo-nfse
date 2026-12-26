import type { DataSource } from 'typeorm';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import { runHolderBackfillCommand } from './certificate-holder-backfill.cli';

jest.mock('@/infra/database/rls-connection-scope', () => ({
  installRlsConnectionScope: jest.fn(),
}));

describe('runHolderBackfillCommand', () => {
  it('installs the RLS scope after connecting and before reading, then closes', async () => {
    const calls: string[] = [];
    (installRlsConnectionScope as jest.Mock).mockImplementation(() =>
      calls.push('install'),
    );
    const dataSource = {
      initialize: jest.fn(() => {
        calls.push('initialize');
        return Promise.resolve();
      }),
      destroy: jest.fn(() => {
        calls.push('destroy');
        return Promise.resolve();
      }),
      getRepository: jest.fn(() => {
        calls.push('read');
        return {
          createQueryBuilder: () => {
            const qb = {
              where: () => qb,
              orderBy: () => qb,
              take: () => qb,
              getMany: () => Promise.resolve([]),
            };
            return qb;
          },
        };
      }),
    } as unknown as DataSource;
    process.env.NFSE_MASTER_KEY = 'chave-mestra-de-teste';

    await runHolderBackfillCommand(dataSource, false);

    expect(calls).toEqual(['initialize', 'install', 'read', 'destroy']);
  });
});
