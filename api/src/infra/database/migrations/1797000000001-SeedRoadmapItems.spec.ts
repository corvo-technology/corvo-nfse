import type { QueryRunner } from 'typeorm';
import { SeedRoadmapItems1797000000001 } from './1797000000001-SeedRoadmapItems';

function runnerWith(existing: unknown[]) {
  const inserts: unknown[][] = [];
  const runner = {
    connection: {
      options: { schema: 'corvo' },
      driver: { escape: (v: string) => `"${v}"` },
    },
    query: jest.fn((sql: string, params?: unknown[]) => {
      if (sql.startsWith('SELECT')) return Promise.resolve(existing);
      inserts.push(params ?? []);
      return Promise.resolve(undefined);
    }),
  } as unknown as QueryRunner;
  return { runner, inserts };
}

describe('SeedRoadmapItems', () => {
  it('insere os sete itens iniciais quando a tabela está vazia', async () => {
    const { runner, inserts } = runnerWith([]);
    await new SeedRoadmapItems1797000000001().up(runner);
    expect(inserts).toHaveLength(7);
    expect(inserts.filter((i) => i[0] === 'launched')).toHaveLength(3);
    expect(inserts.filter((i) => i[0] === 'planned')).toHaveLength(3);
    expect(inserts.filter((i) => i[0] === 'idea')).toHaveLength(1);
  });

  it('não mexe em nada se a tabela já tem itens', async () => {
    const { runner, inserts } = runnerWith([{ '?column?': 1 }]);
    await new SeedRoadmapItems1797000000001().up(runner);
    expect(inserts).toHaveLength(0);
  });
});
