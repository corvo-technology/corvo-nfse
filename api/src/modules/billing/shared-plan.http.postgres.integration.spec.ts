/* eslint-disable @typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-assignment,@typescript-eslint/no-require-imports */
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import Redis from 'ioredis';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { DOCUMENT_STORAGE } from '@/infra/storage/domain/document-storage';
import {
  configureHttpGlobalPrefix,
  configureHttpTransport,
} from '@/bootstrap-http';
import { createValidationPipe } from '@/shared/http/validation-pipe';
import { AuthIdentityService } from '@/modules/auth/application/auth-identity.service';
import { PasswordlessWorkspaceService } from '@/modules/auth/application/passwordless-workspace.service';
import { MembershipService } from '@/modules/auth/application/membership.service';
import { CookieSessionService } from '@/modules/auth/application/cookie-session.service';
import { CookiePolicyService } from '@/modules/auth/application/cookie-policy.service';
import { ApiKeyService } from '@/modules/auth/application/api-key.service';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { AuthUser } from '@/modules/auth/domain/auth-user';
import { BillingProvider } from '@/modules/billing/domain/billing-provider.port';
import { EmailService } from '@/modules/email/application/email.service';
import { DeletionBilling } from '@/modules/account-deletion/application/deletion-billing';
import { DeletionJobService } from '@/modules/account-deletion/application/deletion-job.service';
import { DeletionNotifier } from '@/modules/account-deletion/application/deletion-notifier';
import { WorkspaceMarker } from '@/modules/account-deletion/application/workspace-marker';
import { DeletionStore } from '@/modules/account-deletion/infra/deletion.store';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
const redisUrl = process.env.RATE_LIMIT_TEST_REDIS_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Shared plan tests require a local _test database');
const describeReal = url && redisUrl ? describe : describe.skip;
const schema = `shared_http_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const ORIGIN = 'http://localhost:3000';
const DAY = 86_400_000;

describeReal('shared plan over HTTP', () => {
  let admin: DataSource;
  let db: DataSource;
  let app: NestExpressApplication;
  let job: DeletionJobService;
  let redis: Redis;
  const previousEnv = { ...process.env };
  const notices: Array<{ to: string; subject: string; text: string }> = [];
  const codes = new Map<string, string>();
  const storage = {
    deleteWorkspaceFiles: jest.fn().mockResolvedValue(0),
  };
  const t = (name: string) => `"${schema}"."${name}"`;
  const server = (): Server => app.getHttpServer();

  async function signIn(activeTenantId: string, userId: string) {
    const created = await app.get(CookieSessionService).createSession({
      authUserId: userId,
      activeTenantId,
      userAgent: null,
      ipHash: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const cookie = `${app.get(CookiePolicyService).name('session')}=${created.sessionToken}`;
    const csrf = app
      .get(CookieSessionService)
      .generateCsrfToken(created.session.id);
    return (method: 'get' | 'post' | 'patch', path: string) =>
      request(server())
        [method](`/v1/${path}`)
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .set('x-csrf-token', csrf)
        .set('X-Corvo-Environment', 'live');
  }
  type Caller = Awaited<ReturnType<typeof signIn>>;

  async function newPerson(label: string) {
    const email = `${label}-${randomUUID()}@example.com`;
    const { user } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(email);
    await app.get(PasswordlessWorkspaceService).ensureWorkspace(user);
    return user;
  }

  async function payFor(tenantId: string) {
    await admin.query(
      `UPDATE ${t('tenants')} SET plan_id = (SELECT id FROM ${t('plans')} WHERE slug = 'solo') WHERE id = $1`,
      [tenantId],
    );
    await admin.query(
      `UPDATE ${t('tenant_billing')} SET stripe_status = 'active', paid_until = $2,
         current_period_start = $3, current_period_end = $2 WHERE tenant_id = $1`,
      [
        tenantId,
        new Date(Date.now() + 20 * DAY),
        new Date(Date.now() - 10 * DAY),
      ],
    );
  }

  const create = (call: Caller, body: object, key: string = randomUUID()) =>
    call('post', 'workspaces').set('Idempotency-Key', key).send(body);

  const eventually = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(check()).toBe(true);
  };

  let owner: AuthUser;
  let admin2: AuthUser;
  let outsider: AuthUser;
  const owns = () => signIn(owner.id, owner.id);
  const works = () => signIn(child, owner.id);
  let asMember: Caller;
  let asOutsider: Caller;
  let child: string;

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: url,
      DB_SCHEMA: schema,
      REDIS_URL: redisUrl,
      REDIS_KEY_PREFIX: schema,
      SENTRY_ENABLED: 'false',
      OTEL_ENABLED: 'false',
      LOG_LEVEL: 'silent',
      CORS_ORIGINS: ORIGIN,
      NFSE_TEST_PROVIDER: 'fake',
      NFE_TEST_PROVIDER: 'fake',
      RATE_LIMIT_AUTHENTICATED: '100000',
      RATE_LIMIT_PUBLIC: '100000',
      RATE_LIMIT_PRE_AUTH: '100000',
      RATE_LIMIT_TENANT: '100000',
    });
    redis = new Redis(redisUrl!);
    admin = new DataSource(
      createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
    );
    await admin.initialize();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.runMigrations();
    const password = randomBytes(24).toString('hex');
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
    );
    const [current]: Array<{ role: string }> = await admin.query(
      'SELECT current_user AS role',
    );
    execFileSync(
      'psql',
      [
        url!,
        '-w',
        '-v',
        `runtime_role=${role}`,
        '-v',
        `migration_role=${current.role}`,
        '-v',
        `app_schema=${schema}`,
        '-f',
        resolve(process.cwd(), 'scripts/provision-runtime-role.sql'),
      ],
      { stdio: 'pipe' },
    );
    const runtimeUrl = new URL(url!);
    runtimeUrl.username = role;
    runtimeUrl.password = password;
    db = await new DataSource(
      createTypeOrmOptions({
        url: runtimeUrl.toString(),
        schema,
        ssl: false,
        logging: false,
      }),
    ).initialize();
    const { AppModule } = require('@/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(db)
      .overrideProvider(DOCUMENT_STORAGE)
      .useValue(storage)
      .overrideProvider(BillingProvider)
      .useValue({ enabled: true, liveSubscriptions: () => [] })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      rawBody: true,
      logger: false,
    });
    configureHttpTransport(app);
    configureHttpGlobalPrefix(app, 'v1');
    app.useGlobalPipes(createValidationPipe());
    await app.init();
    jest
      .spyOn(EmailService.prototype, 'enqueueNotice')
      .mockImplementation((to, email) => {
        notices.push({ to, subject: email.subject, text: email.text });
        return Promise.resolve();
      });
    jest
      .spyOn(EmailService.prototype, 'enqueueOtp')
      .mockImplementation((input) => {
        codes.set(input.to, input.code);
        return Promise.resolve();
      });
    const get = <T>(token: new (...args: never[]) => T): T =>
      app.get(token, { strict: false });
    job = new DeletionJobService(
      get(DeletionStore),
      new TenantWorkDiscovery(db),
      get(DeletionBilling),
      get(WorkspaceMarker),
      get(DeletionNotifier),
      storage as never,
      new ConfigService({}),
    );

    owner = await newPerson('owner');
    admin2 = await newPerson('member');
    outsider = await newPerson('outsider');
    await admin.query(
      `UPDATE ${t('auth_users')} SET name = 'Ana Exemplo' WHERE id = $1`,
      [owner.id],
    );
    await payFor(owner.id);
    await app.get(MembershipService).create({
      authUserId: admin2.id,
      tenantId: owner.id,
      role: 'admin',
    });
    asMember = await signIn(owner.id, admin2.id);
    asOutsider = await signIn(outsider.id, outsider.id);
  }, 120_000);

  afterAll(async () => {
    jest.restoreAllMocks();
    redis?.disconnect();
    await app?.close().catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.destroy();
    }
    process.env = previousEnv;
  }, 60_000);

  describe('creating', () => {
    it('refuses someone who does not own the payer, or whose payer has no live plan', async () => {
      for (const call of [asMember, asOutsider]) {
        const refused = await create(call, {
          name: 'Cliente',
          billing: 'shared',
        }).expect(403);
        expect(refused.body.code).toBe('ERROR_WORKSPACE_PLAN_REQUIRED');
      }
    });

    it('validates the limit', async () => {
      await create(await owns(), { name: 'X', monthlyLimit: 3 }).expect(400);
      for (const monthlyLimit of [0, -1, 1.5, '3'])
        await create(await owns(), {
          name: 'Xis',
          billing: 'shared',
          monthlyLimit,
        }).expect(400);
    });

    it('creates a shared workspace once per key, on the trail', async () => {
      const key = randomUUID();
      const body = { name: 'Cliente A', billing: 'shared', monthlyLimit: 5 };
      const first = await create(await owns(), body, key).expect(201);
      child = first.body.data.id as string;
      const again = await create(await owns(), body, key).expect(201);
      expect(again.body.data.id).toBe(child);
      const [row] = await admin.query(
        `SELECT billing_tenant_id, monthly_note_limit FROM ${t('tenants')} WHERE id = $1`,
        [child],
      );
      expect(row).toEqual({
        billing_tenant_id: owner.id,
        monthly_note_limit: 5,
      });
      const [audit] = await admin.query(
        `SELECT metadata FROM ${t('account_audit_events')} WHERE tenant_id = $1 AND action = 'workspace.created'`,
        [child],
      );
      expect(audit.metadata).toMatchObject({
        billing: 'shared',
        monthlyLimit: 5,
      });
    });

    it('keeps one level: created from a shared workspace, the payer is its payer', async () => {
      const made = await create(await works(), {
        name: 'Cliente B',
        billing: 'shared',
      }).expect(201);
      const [row] = await admin.query(
        `SELECT billing_tenant_id FROM ${t('tenants')} WHERE id = $1`,
        [made.body.data.id],
      );
      expect(row.billing_tenant_id).toBe(owner.id);
    });

    it('tells the selector who shares, and the payer only to the owner', async () => {
      await app.get(MembershipService).create({
        authUserId: admin2.id,
        tenantId: child,
        role: 'admin',
      });
      const mine = await (await owns())('get', 'auth/session').expect(200);
      const tenants = (body: any) => body.data.availableTenants as any[];
      expect(
        tenants(mine.body).find((x) => x.tenantId === child),
      ).toMatchObject({
        sharesPlan: true,
        payerTenantId: owner.id,
        planName: expect.any(String),
        planActive: true,
      });
      const theirs = await asMember('get', 'auth/session').expect(200);
      expect(
        tenants(theirs.body).find((x) => x.tenantId === child),
      ).toMatchObject({
        sharesPlan: true,
        payerTenantId: null,
        planName: null,
      });
    });
  });

  describe('usage and limits', () => {
    it('shows the payer its total and, to the owner only, every workspace', async () => {
      const answer = await (
        await owns()
      )('get', 'workspaces/usage').expect(200);
      expect(answer.body.data).toMatchObject({
        role: 'payer',
        planSlug: 'solo',
        used: 0,
        // The welcome notes of a first workspace.
        avulsoBalance: 5,
      });
      expect(answer.body.data.workspaces[0]).toMatchObject({
        id: owner.id,
        isPrincipal: true,
      });
      expect(answer.body.data.workspaces).toHaveLength(3);
      const member = await asMember('get', 'workspaces/usage').expect(200);
      expect(member.body.data.workspaces).toHaveLength(1);
    });

    it('shows a shared workspace only its own figures', async () => {
      const answer = await (
        await works()
      )('get', 'workspaces/usage').expect(200);
      expect(answer.body.data).toEqual({
        role: 'shared',
        used: 0,
        monthlyLimit: 5,
        remaining: 5,
        periodEnd: expect.any(String),
        payerContactName: 'Ana Exemplo',
        workspaces: [],
      });
      const plan = await (await works())('get', 'billing/plan').expect(200);
      expect(plan.body.data).toMatchObject({
        shared: true,
        plan: {
          slug: 'shared',
          monthly_allowance: 5,
          monthly_price_cents: 0,
        },
        subscription: { paid_until: null, pix_subscription: null },
        usage: { hard_limit: 5, avulso_balance: 0, credits_remaining: 5 },
      });
      const usage = await (await works())('get', 'billing/usage').expect(200);
      expect(usage.body.data).toMatchObject({
        shared: true,
        canEmit: true,
        monthlyAllowance: 5,
        avulsoBalance: 0,
      });
      const credits = await (await works())('get', 'credits').expect(200);
      expect(credits.body.data).toMatchObject({ balance: 5, avulsoBalance: 0 });
    });

    it('lets only the payer owner change a limit, at once', async () => {
      await asMember('patch', `workspaces/${child}`)
        .send({ monthlyLimit: 9 })
        .expect(404);
      await asOutsider('patch', `workspaces/${child}`)
        .send({ monthlyLimit: 9 })
        .expect(404);
      await (
        await owns()
      )('patch', `workspaces/${owner.id}`)
        .send({ monthlyLimit: 9 })
        .expect(404);
      await (
        await owns()
      )('patch', 'workspaces/nope')
        .send({ monthlyLimit: 9 })
        .expect(404);
      await (await owns())('patch', `workspaces/${child}`).send({}).expect(400);
      await (
        await owns()
      )('patch', `workspaces/${child}`)
        .send({ monthlyLimit: 0 })
        .expect(400);
      const changed = await (
        await owns()
      )('patch', `workspaces/${child}`)
        .send({ monthlyLimit: null })
        .expect(200);
      expect(changed.body.data).toEqual({
        id: child,
        name: 'Cliente A',
        monthlyLimit: null,
      });
      const open = await (await works())('get', 'workspaces/usage').expect(200);
      expect(open.body.data).toMatchObject({
        monthlyLimit: null,
        remaining: null,
      });
      await (
        await owns()
      )('patch', `workspaces/${child}`)
        .send({ monthlyLimit: 7 })
        .expect(200);
      const trail = await admin.query(
        `SELECT metadata FROM ${t('account_audit_events')} WHERE tenant_id = $1 AND action = 'workspace.limit_changed' ORDER BY occurred_at`,
        [child],
      );
      expect(trail.map((r: any) => r.metadata)).toEqual([
        { from: 5, to: null },
        { from: null, to: 7 },
      ]);
    });

    it('keeps PATCH workspaces/current renaming', async () => {
      const renamed = await (
        await works()
      )('patch', 'workspaces/current')
        .send({ name: 'Cliente Um' })
        .expect(200);
      expect(renamed.body.data.name).toBe('Cliente Um');
    });

    it("asks the payer's owner for more notes once a day", async () => {
      const first = await (
        await works()
      )('post', 'workspaces/current/limit-request').expect(200);
      expect(first.body.data).toEqual({
        requested: true,
        alreadyRequested: false,
      });
      const second = await (
        await works()
      )('post', 'workspaces/current/limit-request').expect(200);
      expect(second.body.data.alreadyRequested).toBe(true);
      await eventually(() =>
        notices.some(
          (n) => n.to === owner.email && /Pedido de mais notas/.test(n.subject),
        ),
      );
      expect(
        notices.filter((n) => /Pedido de mais notas/.test(n.subject)),
      ).toHaveLength(1);
      const own = await (
        await owns()
      )('post', 'workspaces/current/limit-request').expect(409);
      expect(own.body.code).toBe('ERROR_WORKSPACE_NOT_SHARED');
    });

    it('gives the API key of a shared workspace only its own numbers', async () => {
      const key = (
        await app.get(ApiKeyService).create(
          {
            activeTenantId: child,
            principalType: 'tenant_member',
            role: 'admin',
            permissions: [],
          } as unknown as AuthContext,
          { name: 'k', environment: 'test', scope: 'full_access' },
        )
      ).plaintext;
      const answer = await request(server())
        .get('/v1/workspaces/usage')
        .set('x-api-key', key)
        .expect(200);
      expect(answer.body.data.included).toBeNull();
      expect(
        answer.body.data.workspaces.map((row: { id: string }) => row.id),
      ).toEqual([child]);
    });
  });

  it('refuses every way of buying or seeing payments from a shared workspace', async () => {
    const id = randomUUID();
    const session = await works();
    const calls = [
      session('post', 'billing/checkout')
        .set('Idempotency-Key', 'k1')
        .send({ kind: 'avulso', units: 10 }),
      session('post', 'billing/subscribe')
        .set('Idempotency-Key', 'k2')
        .send({ plan_slug: 'solo' }),
      session('post', 'billing/upgrade').send({ plan_slug: 'equipe' }),
      session('post', 'billing/downgrade').send({ plan_slug: 'solo' }),
      session('post', 'billing/portal'),
      session('post', 'billing/pix/cancel'),
      session('get', 'billing/payments'),
      session('get', `billing/payments/${id}/status`),
      session('get', 'billing/checkout/cs_test_123'),
      session('get', 'credits/plans'),
      session('get', 'credits/purchase/preview?units=10'),
      session('post', 'credits/purchase/confirm'),
    ];
    for (const call of calls) {
      const refused = await call;
      const { path } = (refused as unknown as { req: { path: string } }).req;
      expect([path, refused.status, refused.body.code]).toEqual([
        path,
        403,
        'ERROR_WORKSPACE_PLAN_SHARED',
      ]);
    }
    await (await owns())('get', 'billing/payments').expect(200);
  });

  describe('deleting', () => {
    async function confirmation(
      call: Caller,
      user: AuthUser,
      target: 'workspace' | 'account',
    ) {
      const keys = await redis.keys(`${schema}*`);
      if (keys.length) await redis.del(...keys);
      const status = await call('get', 'account-deletion').expect(200);
      const issued = await call('post', 'account-deletion/code')
        .send({ target })
        .expect(200);
      return {
        name: status.body.data.workspace.confirmName as string,
        challengeId: issued.body.data.challengeId as string,
        code: codes.get(user.email)!,
      };
    }

    it('refuses a payer with shared workspaces, and lets a shared one go without giving notes back', async () => {
      const refused = await (
        await owns()
      )('post', 'account-deletion/workspace')
        .send({ name: 'x', challengeId: randomUUID(), code: '123456' })
        .expect(409);
      expect(refused.body.code).toBe('ERROR_WORKSPACE_PAYS_FOR_OTHERS');
      // The marker refuses it too, under the row lock.
      await expect(
        app.get(WorkspaceMarker, { strict: false }).mark({
          tenantId: owner.id,
          requestedBy: owner.id,
          scope: 'workspace',
          now: new Date(),
          scheduledAt: new Date(Date.now() + 30 * DAY),
        }),
      ).rejects.toMatchObject({
        response: { code: 'WORKSPACE_PAYS_FOR_OTHERS' },
      });

      const period = `INSERT INTO ${t('billing_usage_periods')} (tenant_id, plan_slug, period_start, period_end, included, reserved) VALUES ($1, 'solo', '2026-01-01', '2026-02-01', 100, 4)`;
      await admin.query(period, [owner.id]);
      const childSession = await works();
      const body = await confirmation(childSession, owner, 'workspace');
      await childSession('post', 'account-deletion/workspace')
        .send(body)
        .expect(200);
      await job.purgeWorkspace(child, new Date(Date.now() + 31 * DAY));
      expect(
        await admin.query(`SELECT 1 FROM ${t('tenants')} WHERE id = $1`, [
          child,
        ]),
      ).toEqual([]);
      const [left] = await admin.query(
        `SELECT reserved FROM ${t('billing_usage_periods')} WHERE tenant_id = $1 AND period_start = '2026-01-01'`,
        [owner.id],
      );
      expect(left.reserved).toBe(4);
    });

    it('erases payer and shared workspaces together with the account, payer last', async () => {
      const session = await owns();
      const body = await confirmation(session, owner, 'account');
      await session('post', 'account-deletion/account').send(body).expect(200);
      const later = new Date(Date.now() + 31 * DAY);
      // The payer first: its shared workspaces are erased before it.
      await expect(job.purgeWorkspace(owner.id, later)).resolves.toBe(true);
      expect(
        await admin.query(
          `SELECT 1 FROM ${t('tenants')} WHERE id = $1 OR billing_tenant_id = $1`,
          [owner.id],
        ),
      ).toEqual([]);
    });
  });
});
