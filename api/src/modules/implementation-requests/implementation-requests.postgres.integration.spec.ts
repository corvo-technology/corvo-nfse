/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- supertest bodies are untyped */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import { runRetentionRule } from '@/infra/retention/data-retention';
import { implementationRequestRetentionRule } from '@/infra/retention/implementation-request-retention';
import {
  bootPlatformAdminApp,
  ORIGIN,
  type PlatformAdminHttp,
} from '../../../test/support/platform-admin-http';

const databaseUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  databaseUrl &&
  (!['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname) ||
    !new URL(databaseUrl).pathname.endsWith('_test'))
)
  throw new Error(
    'Implementation requests spec requires a local _test database',
  );
const describeReal = databaseUrl ? describe : describe.skip;

jest.setTimeout(120_000);

const PUBLIC = '/v1/public/implementation-requests';
const ADMIN = '/v1/platform/implementation-requests';
const VALID = {
  name: 'Marina Exemplo',
  company: 'Padaria Fictícia Ltda',
  email: 'marina@example.com',
  whatsapp: '(11) 98765-4321',
  issues: ['nfce', 'nfse'],
  turnstileToken: 'token',
};

describeReal('Implementation requests (real Postgres, real AppModule)', () => {
  let ctx: PlatformAdminHttp;
  let turnstile: jest.SpyInstance;
  const http = () => request(ctx.app.getHttpServer());
  const headers = (who: { cookie: string; csrf: string }) => ({
    Cookie: who.cookie,
    Origin: ORIGIN,
    'X-CSRF-Token': who.csrf,
  });
  const table = () => ctx.table('implementation_requests');
  const rows = () =>
    ctx.owner.query<Record<string, unknown>[]>(
      `SELECT * FROM ${table()} ORDER BY created_at DESC, id DESC`,
    );
  const audit = () =>
    ctx.owner.query<{ action: string; payload: Record<string, unknown> }[]>(
      `SELECT action, payload, reason, target_user_id, target_tenant_id
       FROM ${ctx.table('platform_admin_audit_events')}
       WHERE action LIKE 'implementation_request.%' ORDER BY created_at`,
    );
  const seed = async (company: string, status: string, age: string) => {
    const id = randomUUID();
    await ctx.owner.query(
      `INSERT INTO ${table()} (id, name, company, email, issues, status, created_at, status_changed_at)
       VALUES ($1,'T',$2,'t@example.com','{nfse}',$3, now() - $4::interval, now() - $4::interval)`,
      [id, company, status, age],
    );
    return id;
  };

  beforeAll(async () => {
    const real = global.fetch;
    turnstile = jest.spyOn(global, 'fetch').mockImplementation((url, init) =>
      typeof url === 'string' && url.includes('turnstile')
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                action: 'implementation_request',
              }),
            ),
          )
        : real(url, init),
    );
    ctx = await bootPlatformAdminApp(databaseUrl!, 'cloud');
  }, 120_000);

  afterAll(async () => {
    turnstile?.mockRestore();
    await ctx?.close();
  }, 30_000);

  it('stores a request once, even when sent twice at the same moment', async () => {
    const send = () => http().post(PUBLIC).set({ Origin: ORIGIN }).send(VALID);
    const [first, second] = await Promise.all([send(), send()]);
    expect([first.status, second.status]).toEqual([202, 202]);
    // The order of the choices does not make it another request.
    await send()
      .send({ issues: ['nfse', 'nfce'] })
      .expect(202);

    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      name: VALID.name,
      whatsapp: '11987654321',
      issues: ['nfse', 'nfce'],
      volume: null,
      server: null,
      status: 'new',
    });
    // Nothing about the proof or the address the request came from.
    expect(Object.keys(stored[0]).sort()).toEqual([
      'company',
      'created_at',
      'email',
      'id',
      'issues',
      'name',
      'server',
      'status',
      'status_changed_at',
      'volume',
      'whatsapp',
    ]);
  });

  it('stores again when something differs or ten minutes passed', async () => {
    await ctx.owner.query(
      `UPDATE ${table()} SET created_at = now() - interval '11 minutes'`,
    );
    await http().post(PUBLIC).set({ Origin: ORIGIN }).send(VALID).expect(202);
    await http()
      .post(PUBLIC)
      .set({ Origin: ORIGIN })
      .send({ ...VALID, server: 'yes' })
      .expect(202);
    expect(await rows()).toHaveLength(3);
  });

  it('admin routes: 401 without a session, 404 for a common user', async () => {
    const [row] = await rows();
    const one = `${ADMIN}/${row.id as string}`;
    for (const call of [
      () => http().get(ADMIN),
      () => http().patch(one).send({ status: 'won' }),
      () => http().delete(one),
    ]) {
      await call().set({ Origin: ORIGIN }).expect(401);
      await call().set(headers(ctx.member)).expect(404);
    }
    expect((await rows())[0]).toMatchObject({ status: 'new' });
    expect(await audit()).toHaveLength(0);
  });

  it('lists newest first, pages by cursor, filters and counts by status', async () => {
    await seed('Antiga', 'talking', '30 days');
    const first = await http()
      .get(`${ADMIN}?limit=2`)
      .set(headers(ctx.admin))
      .expect(200);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body.data.items).toHaveLength(2);
    expect(first.body.data.hasMore).toBe(true);
    expect(first.body.data.counts).toEqual({
      new: 3,
      talking: 1,
      won: 0,
      discarded: 0,
    });
    const second = await http()
      .get(`${ADMIN}?limit=2&cursor=${first.body.data.nextCursor as string}`)
      .set(headers(ctx.admin))
      .expect(200);
    const ids = [...first.body.data.items, ...second.body.data.items].map(
      (item: { id: string }) => item.id,
    );
    expect(ids).toEqual((await rows()).map((row) => row.id));
    expect(second.body.data.hasMore).toBe(false);

    const talking = await http()
      .get(`${ADMIN}?status=talking`)
      .set(headers(ctx.admin))
      .expect(200);
    expect(talking.body.data.items).toMatchObject([{ company: 'Antiga' }]);
    await http()
      .get(`${ADMIN}?status=other`)
      .set(headers(ctx.admin))
      .expect(400);
  });

  it('changes the status and deletes, auditing only the id and the status', async () => {
    const [row] = await rows();
    const id = row.id as string;
    const patch = (status: string) =>
      http().patch(`${ADMIN}/${id}`).set(headers(ctx.admin)).send({ status });
    const changed = await patch('talking').expect(200);
    expect(changed.body.data).toMatchObject({ id, status: 'talking' });
    // The same status again neither restarts the retention clock nor adds an event.
    const again = await patch('talking').expect(200);
    expect(again.body.data.statusChangedAt).toBe(
      changed.body.data.statusChangedAt,
    );
    await patch('lost').expect(400);

    await http().delete(`${ADMIN}/${id}`).set(headers(ctx.admin)).expect(204);
    await http().delete(`${ADMIN}/${id}`).set(headers(ctx.admin)).expect(404);
    await http()
      .patch(`${ADMIN}/not-a-uuid`)
      .set(headers(ctx.admin))
      .send({ status: 'won' })
      .expect(404);
    expect((await rows()).map((r) => r.id)).not.toContain(id);

    const events = await audit();
    expect(events).toEqual([
      {
        action: 'implementation_request.status',
        payload: { requestId: id, status: 'talking' },
        reason: null,
        target_user_id: null,
        target_tenant_id: null,
      },
      {
        action: 'implementation_request.delete',
        payload: { requestId: id, status: 'talking' },
        reason: null,
        target_user_id: null,
        target_tenant_id: null,
      },
    ]);
  });

  it('retention deletes what is 12 months without a status change, except deals', async () => {
    await ctx.owner.query(`DELETE FROM ${table()}`);
    await seed('velha nova', 'new', '13 months');
    await seed('velha descartada', 'discarded', '13 months');
    await seed('velha em conversa', 'talking', '13 months');
    await seed('velha fechada', 'won', '30 months');
    await seed('recente', 'new', '11 months');
    const changed = await seed(
      'antiga, mudou há pouco',
      'talking',
      '30 months',
    );
    await ctx.owner.query(
      `UPDATE ${table()} SET status_changed_at = now() WHERE id = $1`,
      [changed],
    );

    await runAsSystem('data_retention', () =>
      runRetentionRule(
        ctx.owner,
        implementationRequestRetentionRule(`"${ctx.schema}"`),
        true,
        () => undefined,
      ),
    );

    expect((await rows()).map((row) => row.company).sort()).toEqual([
      'antiga, mudou há pouco',
      'recente',
      'velha fechada',
    ]);
  });

  it('the migration goes down and up again', async () => {
    const exists = async () =>
      (
        await ctx.owner.query<{ t: string | null }[]>(
          'SELECT to_regclass($1) AS t',
          [table()],
        )
      )[0].t !== null;
    // Newer migrations may sit on top: undo until this table is gone, with a safety stop.
    for (let undone = 0; undone < 50 && (await exists()); undone += 1)
      await ctx.owner.undoLastMigration();
    expect(await exists()).toBe(false);
    await ctx.owner.runMigrations();
    expect(await exists()).toBe(true);
  });
});
