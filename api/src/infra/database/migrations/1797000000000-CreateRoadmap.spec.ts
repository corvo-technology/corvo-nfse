import type { QueryRunner } from 'typeorm';
import { CreateRoadmap1797000000000 } from './1797000000000-CreateRoadmap';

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

describe('CreateRoadmap', () => {
  it('cria as duas tabelas de plataforma, sem RLS e sem chave estrangeira', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateRoadmap1797000000000().up(runner);
    const sql = queries.join('\n');
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "corvo"\.roadmap_items/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS "corvo"\.roadmap_likes/);
    expect(sql).toMatch(/idx_roadmap_items_status/);
    expect(sql).not.toMatch(/ROW LEVEL SECURITY/i);
    expect(sql).not.toMatch(/REFERENCES/i);
  });

  it('limita o status aos seis valores e dá a uma pessoa uma curtida por item', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateRoadmap1797000000000().up(runner);
    const sql = queries.join('\n');
    expect(sql).toMatch(
      /CHECK \(status IN \('pending', 'idea', 'planned', 'in_progress', 'launched', 'declined'\)\)/,
    );
    expect(sql).toMatch(/PRIMARY KEY \(item_id, auth_user_id\)/);
  });

  it('down remove as duas tabelas', async () => {
    const { runner, queries } = fakeRunner();
    await new CreateRoadmap1797000000000().down(runner);
    const sql = queries.join('\n');
    expect(sql).toMatch(/DROP TABLE IF EXISTS "corvo"\.roadmap_likes/);
    expect(sql).toMatch(/DROP TABLE IF EXISTS "corvo"\.roadmap_items/);
  });
});
