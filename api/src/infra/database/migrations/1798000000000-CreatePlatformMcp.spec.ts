import type { QueryRunner } from 'typeorm';
import { CreatePlatformMcp1798000000000 } from './1798000000000-CreatePlatformMcp';

function fakeRunner() {
  const queries: string[] = [];
  const runner = {
    connection: {
      options: { schema: 'corvo' },
      driver: { escape: (name: string) => `"${name}"` },
    },
    query: jest.fn((sql: string) => {
      queries.push(sql);
      return Promise.resolve();
    }),
  } as unknown as QueryRunner;
  return { runner, queries };
}

describe('CreatePlatformMcp1798000000000', () => {
  it('cria as três tabelas sem tocar nas conexões de clientes', async () => {
    const { runner, queries } = fakeRunner();
    await new CreatePlatformMcp1798000000000().up(runner);
    const sql = queries.join('\n');
    for (const table of [
      'platform_mcp_connections',
      'platform_mcp_refresh_tokens',
      'platform_mcp_authorization_codes',
    ])
      expect(sql).toContain(`CREATE TABLE "corvo".${table}`);
    expect(sql).not.toMatch(/\bmcp_connections\b(?<!platform_mcp_connections)/);
    expect(sql).not.toMatch(/refresh_token text|\bcode text/);
  });

  it('down remove as três', async () => {
    const { runner, queries } = fakeRunner();
    await new CreatePlatformMcp1798000000000().down(runner);
    expect(queries).toHaveLength(3);
    for (const sql of queries)
      expect(sql).toMatch(/^DROP TABLE IF EXISTS "corvo"\.platform_mcp_/);
  });
});
