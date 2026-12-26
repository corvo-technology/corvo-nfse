import type { QueryRunner } from 'typeorm';
import { CreateMonitorTables1794800000000 } from './1794800000000-CreateMonitorTables';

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

describe('CreateMonitorTables', () => {
  it('cria as duas tabelas sem RLS e com índice único só para achados abertos', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateMonitorTables1794800000000().up(runner);
    const sql = queries.join('\n');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "corvo"\.monitor_findings/);
    expect(sql).toMatch(
      /CREATE TABLE IF NOT EXISTS "corvo"\.checkout_failures/,
    );
    expect(sql).toMatch(
      /UNIQUE INDEX IF NOT EXISTS uq_monitor_findings_open .*\(code, target_key\) WHERE resolved_at IS NULL/,
    );
    expect(sql).not.toMatch(/ROW LEVEL SECURITY/i);
    expect(sql).not.toMatch(/REFERENCES/i);
  });

  it('down remove as tabelas', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateMonitorTables1794800000000().down(runner);
    expect(queries.join('\n')).toMatch(
      /DROP TABLE IF EXISTS "corvo"\.monitor_findings/,
    );
  });
});
