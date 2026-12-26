import { WeeklyStatsRepository } from './weekly-stats.repository';

jest.mock('@/infra/persistence/typeorm/tenant-context.storage', () => ({
  runWithTenant: (_tenant: string, work: () => unknown) => work(),
}));

/** A query builder that remembers every condition it was given and answers with canned rows. */
function recordingBuilder(raw: unknown[], count = 0) {
  const conditions: string[] = [];
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  for (const name of [
    'select',
    'addSelect',
    'groupBy',
    'addGroupBy',
    'orderBy',
    'limit',
    'setParameter',
    'innerJoin',
    'having',
  ])
    builder[name] = jest.fn(chain);
  for (const name of ['where', 'andWhere'])
    builder[name] = jest.fn((condition: string) => {
      conditions.push(condition);
      return builder;
    });
  builder.getRawMany = jest.fn().mockResolvedValue(raw);
  builder.getCount = jest.fn().mockResolvedValue(count);
  return { builder, conditions };
}

function repositoryWith(raws: { nfse: unknown[]; docs: unknown[] }) {
  const nfse = recordingBuilder(raws.nfse, 2);
  const docs = recordingBuilder(raws.docs, 1);
  const db = {
    repository: jest.fn((entity: { name: string }) => ({
      createQueryBuilder: () =>
        (entity.name === 'InvoiceOrmEntity' ? nfse : docs).builder,
    })),
  };
  return {
    repo: new WeeklyStatsRepository(db as never),
    nfse: nfse.conditions,
    docs: docs.conditions,
  };
}

const tenantId = 'tenant-1';
const from = new Date('2026-11-20T19:00:00Z');
const to = new Date('2026-11-27T19:00:00Z');

describe('WeeklyStatsRepository (live and authorized only)', () => {
  it('counts only live, authorized notes in both tables: cancelled and test ones are out', async () => {
    const f = repositoryWith({
      nfse: [{ companyId: 'c1', count: '3', total: '150.50' }],
      docs: [
        { companyId: 'c1', model: 55, count: '1', total: '99.90' },
        { companyId: 'c2', model: '65', count: '2', total: '20.00' },
      ],
    });
    const rows = await f.repo.issuedBetween(tenantId, from, to);
    for (const conditions of [f.nfse, f.docs]) {
      const text = conditions.join(' | ');
      expect(text).toContain("environment = 'live'");
      expect(text).toContain("status = 'authorized'");
      expect(text).toMatch(/authorized_at >= :from AND .*authorized_at < :to/);
    }
    expect(rows).toEqual([
      { type: 'nfse', companyId: 'c1', count: 3, totalCents: 15_050 },
      { type: 'nfe', companyId: 'c1', count: 1, totalCents: 9_990 },
      { type: 'nfce', companyId: 'c2', count: 2, totalCents: 2_000 },
    ]);
  });

  it('top customers and rejected notes are live only too', async () => {
    const f = repositoryWith({
      nfse: [{ name: 'Ana', total: '100.00' }],
      docs: [{ name: 'Ana', total: '50.00' }],
    });
    expect(await f.repo.topCustomers(tenantId, from, to, 3)).toEqual([
      { name: 'Ana', totalCents: 15_000 },
    ]);
    expect(await f.repo.rejectedBetween(tenantId, from, to)).toBe(3);
    expect(await f.repo.inManualReview(tenantId)).toBe(3);
    for (const conditions of [f.nfse, f.docs])
      expect(
        conditions.filter((c) => c.includes("'live'")).length,
      ).toBeGreaterThan(2);
  });
});
