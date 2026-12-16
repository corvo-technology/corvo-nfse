import type { QueryRunner } from 'typeorm';
import { CreateIbptRates1795000000000 } from './1795000000000-CreateIbptRates';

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

describe('CreateIbptRates', () => {
  it('cria a tabela de plataforma, com chave primária NCM, ex e UF, sem RLS', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateIbptRates1795000000000().up(runner);
    const sql = queries.join('\n');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "corvo"\.ibpt_rates/);
    expect(sql).toMatch(/PRIMARY KEY \(ncm, ex, uf\)/);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY/i);
    expect(sql).not.toMatch(/REFERENCES/i);
  });

  it('down remove a tabela', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateIbptRates1795000000000().down(runner);
    expect(queries.join('\n')).toMatch(
      /DROP TABLE IF EXISTS "corvo"\.ibpt_rates/,
    );
  });
});
