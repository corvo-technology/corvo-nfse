import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import type { PlatformReadSession } from '../platform-read-session';
import { PlatformHealthReadRepository } from './platform-health.read-repository';

const NOW = new Date('2026-12-12T15:00:00Z');

function build(monitorEnabled: boolean | undefined, answers: unknown[][]) {
  const q = jest.fn();
  for (const a of answers) q.mockResolvedValueOnce(a);
  const run = jest.fn((work: (qq: typeof q) => Promise<unknown>) => work(q));
  const repo = new PlatformHealthReadRepository(
    { run } as unknown as PlatformReadSession,
    { options: { schema: 'corvo' } } as unknown as DataSource,
    { get: () => monitorEnabled } as unknown as ConfigService,
  );
  return { repo, q };
}

describe('PlatformHealthReadRepository', () => {
  it('devolve abertos e resolvidos nas últimas 24 h', async () => {
    const { repo, q } = build(true, [
      [
        {
          id: 'f1',
          code: 'nota_travada',
          target_key: 'tenant-1',
          details: { ids: ['a', 'b'], count: 2, extra: { taxa: 0.5 } },
          first_seen_at: new Date('2026-12-12T10:00:00Z'),
          last_seen_at: new Date('2026-12-12T14:15:00Z'),
          resolved_at: null,
        },
      ],
      [
        {
          id: 'f2',
          code: 'fila_emissao_parada',
          target_key: 'global',
          details: {},
          first_seen_at: new Date('2026-12-12T08:00:00Z'),
          last_seen_at: new Date('2026-12-12T09:15:00Z'),
          resolved_at: new Date('2026-12-12T09:30:00Z'),
        },
      ],
    ]);
    const out = await repo.snapshot(NOW);
    expect(out.monitorEnabled).toBe(true);
    expect(out.open).toEqual([
      {
        id: 'f1',
        code: 'nota_travada',
        targetKey: 'tenant-1',
        count: 2,
        ids: ['a', 'b'],
        extra: { taxa: 0.5 },
        firstSeenAt: '2026-12-12T10:00:00.000Z',
        lastSeenAt: '2026-12-12T14:15:00.000Z',
        resolvedAt: null,
      },
    ]);
    expect(out.resolvedLast24h).toHaveLength(1);
    expect(out.resolvedLast24h[0]).toMatchObject({
      code: 'fila_emissao_parada',
      count: 0,
      ids: [],
      resolvedAt: '2026-12-12T09:30:00.000Z',
    });
    const calls = q.mock.calls as unknown[][];
    expect(String(calls[0][0])).toMatch(/resolved_at IS NULL/);
    expect(calls[1][1]).toEqual([new Date('2026-12-11T15:00:00Z')]);
  });

  it('vigia desligada e sem achados', async () => {
    const { repo } = build(undefined, [[], []]);
    expect(await repo.snapshot(NOW)).toEqual({
      monitorEnabled: false,
      open: [],
      resolvedLast24h: [],
    });
  });
});
