import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { SeedRoadmapItems1797000000001 } from '@/infra/database/migrations/1797000000001-SeedRoadmapItems';
import { RoadmapRepository } from './roadmap.repository';
import { AddRoadmapArchivedStatus1798100000000 } from '@/infra/database/migrations/1798100000000-AddRoadmapArchivedStatus';
import { PUBLIC_STATUSES } from '../application/roadmap.service';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
const describePostgres = url ? describe : describe.skip;
// Each run owns a schema; no shared schema is dropped or truncated.
const schema = `CorvoRoadmap_${randomUUID().replaceAll('-', '')}`;

describePostgres('RoadmapRepository (PostgreSQL)', () => {
  let db: DataSource;
  let repo: RoadmapRepository;
  const userA = randomUUID();
  const userB = randomUUID();
  const tenantA = randomUUID();
  const tenantB = randomUUID();

  beforeAll(async () => {
    db = new DataSource(
      createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
    );
    await db.initialize();
    await db.query(`CREATE SCHEMA "${schema}"`);
    await db.runMigrations();
    repo = new RoadmapRepository(db);
  });

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await db.destroy();
    }
  });

  beforeEach(async () => {
    await db.query(`DELETE FROM "${schema}".roadmap_likes`);
    await db.query(`DELETE FROM "${schema}".roadmap_items`);
  });

  const item = (status: 'idea' | 'planned' | 'launched' = 'idea', n = 1) =>
    repo.insert({
      status,
      titlePt: `Titulo ${n}`,
      descriptionPt: 'Descricao de teste',
    });

  it('the seed migration fills an empty table once and the items carry the launch month', async () => {
    // beforeEach emptied the table: run the seed up again on the empty table.
    const runner = db.createQueryRunner();
    try {
      await new SeedRoadmapItems1797000000001().up(runner);
      const first = await repo.listByStatus(['idea', 'planned', 'launched']);
      expect(first).toHaveLength(7);
      expect(
        first.filter((r) => r.status === 'launched').map((r) => r.launchedAt),
      ).toEqual([
        '2026-12-01T00:00:00.000Z',
        '2026-12-01T00:00:00.000Z',
        '2026-11-01T00:00:00.000Z',
      ]);
      await new SeedRoadmapItems1797000000001().up(runner);
      expect(
        await repo.listByStatus(['idea', 'planned', 'launched']),
      ).toHaveLength(7);
    } finally {
      await runner.release();
    }
  });

  it('liking twice counts once; unliking without a like changes nothing', async () => {
    const a = await item();
    await repo.like(a.id, userA, tenantA);
    await repo.like(a.id, userA, tenantB);
    expect(await repo.countLikes(a.id)).toBe(1);
    await repo.unlike(a.id, userB);
    expect(await repo.countLikes(a.id)).toBe(1);
    expect(await repo.likedItemIds(userA, [a.id])).toEqual(new Set([a.id]));
    expect(await repo.likedItemIds(userB, [a.id])).toEqual(new Set());
    // The first workspace stays.
    const rows = await db.query<{ tenant_id: string }[]>(
      `SELECT tenant_id FROM "${schema}".roadmap_likes WHERE item_id = $1`,
      [a.id],
    );
    expect(rows[0].tenant_id).toBe(tenantA);
  });

  it('update to launched fills launchedAt, keeps it while launched, and clears it when it leaves', async () => {
    const a = await item('planned');
    expect(a.launchedAt).toBeNull();
    const launched = await repo.update(a.id, { status: 'launched' });
    expect(launched?.launchedAt).not.toBeNull();
    const again = await repo.update(a.id, { titlePt: 'Novo titulo' });
    expect(again?.launchedAt).toBe(launched?.launchedAt);
    const kept = await repo.update(a.id, { status: 'launched' });
    expect(kept?.launchedAt).toBe(launched?.launchedAt);
    const back = await repo.update(a.id, { status: 'planned' });
    expect(back?.launchedAt).toBeNull();
    expect(await repo.update(randomUUID(), { status: 'idea' })).toBeNull();
  });

  it('archiving keeps launchedAt and coming back to launched reuses it', async () => {
    const a = await item('launched');
    await db.query(
      `UPDATE "${schema}".roadmap_items SET launched_at = '2026-03-01T00:00:00Z' WHERE id = $1`,
      [a.id],
    );
    const archived = await repo.update(a.id, { status: 'archived' });
    expect(archived?.launchedAt).toBe('2026-03-01T00:00:00.000Z');
    const edited = await repo.update(a.id, { status: 'archived' });
    expect(edited?.launchedAt).toBe('2026-03-01T00:00:00.000Z');
    expect(await repo.listByStatus([...PUBLIC_STATUSES])).toEqual([]);
    const back = await repo.update(a.id, { status: 'launched' });
    expect(back?.launchedAt).toBe('2026-03-01T00:00:00.000Z');
    // Leaving `archived` for anything else clears the date, as before.
    await repo.update(a.id, { status: 'archived' });
    const declined = await repo.update(a.id, { status: 'declined' });
    expect(declined?.launchedAt).toBeNull();
  });

  it('an item archived before ever launching gets the date when it launches', async () => {
    const a = await item('idea');
    const archived = await repo.update(a.id, { status: 'archived' });
    expect(archived?.launchedAt).toBeNull();
    const launched = await repo.update(a.id, { status: 'launched' });
    expect(launched?.launchedAt).not.toBeNull();
  });

  it('the archived status migration goes down and up again with an archived row', async () => {
    const a = await item('launched');
    await repo.update(a.id, { status: 'archived' });
    const migration = new AddRoadmapArchivedStatus1798100000000();
    const runner = db.createQueryRunner();
    try {
      await migration.down(runner);
      expect((await repo.find(a.id))?.status).toBe('declined');
      await expect(repo.update(a.id, { status: 'archived' })).rejects.toThrow(
        /ck_roadmap_items_status/,
      );
      await migration.up(runner);
      expect((await repo.update(a.id, { status: 'archived' }))?.status).toBe(
        'archived',
      );
    } finally {
      await runner.release();
    }
  });

  it('remove: has_likes while liked, removed once unliked, not_found for a missing id', async () => {
    const a = await item();
    await repo.like(a.id, userA, tenantA);
    expect(await repo.remove(a.id)).toBe('has_likes');
    expect(await repo.find(a.id)).not.toBeNull();
    await repo.unlike(a.id, userA);
    expect(await repo.remove(a.id)).toBe('removed');
    expect(await repo.remove(a.id)).toBe('not_found');
  });

  it('listByStatus: open items by likes then creation; launched by launchedAt desc', async () => {
    const first = await item('idea', 1);
    const second = await item('idea', 2);
    const third = await item('planned', 3);
    await repo.like(third.id, userA, tenantA);
    await repo.like(third.id, userB, tenantA);
    await repo.like(second.id, userA, tenantA);
    const open = await repo.listByStatus(['idea', 'planned']);
    expect(open.map((r) => r.id)).toEqual([third.id, second.id, first.id]);
    expect(open.map((r) => r.likes)).toEqual([2, 1, 0]);

    const l1 = await item('launched', 4);
    const l2 = await item('launched', 5);
    await db.query(
      `UPDATE "${schema}".roadmap_items SET launched_at = $2 WHERE id = $1`,
      [l1.id, '2026-11-01T00:00:00Z'],
    );
    await db.query(
      `UPDATE "${schema}".roadmap_items SET launched_at = $2 WHERE id = $1`,
      [l2.id, '2026-12-01T00:00:00Z'],
    );
    const launched = await repo.listByStatus(['launched']);
    expect(launched.map((r) => r.id)).toEqual([l2.id, l1.id]);
    // The hidden statuses never come out of a public listing.
    await repo.insert({
      status: 'pending',
      titlePt: 'Pend',
      descriptionPt: 'Descricao',
    });
    expect(
      (
        await repo.listByStatus(['idea', 'planned', 'in_progress', 'launched'])
      ).some((r) => r.status === 'pending'),
    ).toBe(false);
  });

  it('suggestionsBy and the counters only see the own suggestions', async () => {
    await repo.insert({
      status: 'pending',
      titlePt: 'Minha',
      descriptionPt: 'Descricao longa',
      suggestedByAuthUserId: userA,
      suggestedByTenantId: tenantA,
    });
    await repo.insert({
      status: 'pending',
      titlePt: 'Dele',
      descriptionPt: 'Descricao longa',
      suggestedByAuthUserId: userB,
      suggestedByTenantId: tenantB,
    });
    expect((await repo.suggestionsBy(userA)).map((r) => r.titlePt)).toEqual([
      'Minha',
    ]);
    expect(await repo.countPendingBy(userA)).toBe(1);
    expect(
      await repo.countSuggestedSince(userA, new Date(Date.now() - 60_000)),
    ).toBe(1);
    expect(
      await repo.countSuggestedSince(userA, new Date(Date.now() + 60_000)),
    ).toBe(0);
  });

  it('adminList: payingWorkspaces counts only a paid plan, active, with paid_until in the future', async () => {
    const t = (n: string) => `"${schema}".${n}`;
    const plan = async (slug: string) => {
      const id = randomUUID();
      await db.query(
        `INSERT INTO ${t('plans')} (id, slug, name) VALUES ($1, $2, $2)`,
        [id, slug],
      );
      return id;
    };
    const solo = await plan('solo');
    const free = await plan('free');
    const tenant = async (
      planId: string,
      billing: { status: string; paidUntil: string } | null,
    ) => {
      const id = randomUUID();
      await db.query(
        `INSERT INTO ${t('tenants')} (id, plan_id) VALUES ($1, $2)`,
        [id, planId],
      );
      if (billing)
        await db.query(
          `INSERT INTO ${t('tenant_billing')} (tenant_id, stripe_status, paid_until) VALUES ($1, $2, $3)`,
          [id, billing.status, billing.paidUntil],
        );
      return id;
    };
    const future = new Date(Date.now() + 86_400_000 * 10).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const paying = await tenant(solo, { status: 'active', paidUntil: future });
    const expired = await tenant(solo, { status: 'active', paidUntil: past });
    const onFree = await tenant(free, { status: 'active', paidUntil: future });
    const noBilling = await tenant(solo, null);

    const a = await item();
    const likers = [paying, expired, onFree, noBilling];
    for (const tenantId of likers)
      await repo.like(a.id, randomUUID(), tenantId);
    // A second person of the paying workspace: one workspace, two likes.
    await repo.like(a.id, randomUUID(), paying);

    const [row] = await repo.adminList();
    expect(row.likes).toBe(5);
    expect(row.workspaces).toBe(4);
    expect(row.payingWorkspaces).toBe(1);
  });
});
