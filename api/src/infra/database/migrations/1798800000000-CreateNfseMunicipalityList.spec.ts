import type { QueryRunner } from 'typeorm';
import { CreateNfseMunicipalityList1798800000000 } from './1798800000000-CreateNfseMunicipalityList';

function fakeRunner() {
  const queries: string[] = [];
  const runner = {
    connection: {
      options: { schema: 'corvo' },
      driver: { escape: (v: string) => `"${v}"` },
    },
    query: jest.fn((sql: string) => {
      queries.push(sql);
      return Promise.resolve(undefined);
    }),
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('CreateNfseMunicipalityList', () => {
  it('cria a tabela de plataforma com uma linha só, sem RLS', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateNfseMunicipalityList1798800000000().up(runner);
    const sql = queries.join('\n');
    expect(sql).toMatch(
      /CREATE TABLE IF NOT EXISTS "corvo"\.nfse_municipality_list/,
    );
    expect(sql).toMatch(/CHECK \(id = 1\)/);
    expect(sql).toMatch(/INSERT INTO "corvo"\.nfse_municipality_list/);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY/i);
    expect(sql).not.toMatch(/REFERENCES/i);
  });

  it('down remove a tabela', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateNfseMunicipalityList1798800000000().down(runner);
    expect(queries.join('\n')).toMatch(
      /DROP TABLE IF EXISTS "corvo"\.nfse_municipality_list/,
    );
  });
});
