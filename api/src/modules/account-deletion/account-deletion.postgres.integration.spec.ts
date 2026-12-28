/* eslint-disable @typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-argument,@typescript-eslint/no-unsafe-assignment,@typescript-eslint/no-require-imports */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
import { entityDrift } from '@/infra/database/testing/entity-drift';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import {
  DOCUMENT_STORAGE,
  type IDocumentStorage,
} from '@/infra/storage/domain/document-storage';
import { S3DocumentStorage } from '@/infra/storage/infra/s3-storage';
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
import {
  seedWorkspaceResources,
  snapshotWorkspace,
  type WorkspaceResources,
} from '@/modules/auth/testing/two-workspaces.fixture';
import { DeletionBilling } from './application/deletion-billing';
import { DeletionJobService } from './application/deletion-job.service';
import { DeletionNotifier } from './application/deletion-notifier';
import { WorkspaceMarker } from './application/workspace-marker';
import {
  CASCADED_TENANT_TABLES,
  PURGED_TENANT_TABLES,
  RETAINED_TENANT_TABLES,
} from './domain/tenant-tables';
import { DeletionStore } from './infra/deletion.store';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
const redisUrl = process.env.RATE_LIMIT_TEST_REDIS_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Deletion tests require a local _test database');
const describeReal = url && redisUrl ? describe : describe.skip;
const schema = `deletion_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const ORIGIN = 'http://localhost:3000';
const DAY = 86_400_000;

type Caller = (
  method: string,
  path: string,
) => ReturnType<ReturnType<typeof request>['get']>;

describeReal('deleting workspaces and accounts', () => {
  let admin: DataSource;
  let db: DataSource;
  let app: NestExpressApplication;
  let job: DeletionJobService;
  let redis: Redis;
  const previousEnv = { ...process.env };

  // An S3 kept in memory, under the real storage adapter.
  const objects = new Set<string>();
  let refuseDeletes = false;
  const s3 = {
    send: (command: {
      constructor: { name: string };
      input: {
        Prefix?: string;
        Delete?: { Objects: Array<{ Key: string }> };
      };
    }) => {
      if (command.constructor.name === 'ListObjectsV2Command')
        return Promise.resolve({
          Contents: [...objects]
            .filter((key) => key.startsWith(command.input.Prefix!))
            .map((Key) => ({ Key })),
        });
      if (refuseDeletes)
        return Promise.resolve({ Errors: [{ Code: 'InternalError' }] });
      for (const { Key } of command.input.Delete!.Objects) objects.delete(Key);
      return Promise.resolve({});
    },
  };
  let storage: IDocumentStorage;

  const stripe = {
    enabled: true,
    liveSubscriptions: jest.fn((customer: string) =>
      Promise.resolve([`sub_${customer}`]),
    ),
    scheduleChange: jest.fn().mockResolvedValue(undefined),
    cancelNow: jest.fn().mockResolvedValue(undefined),
  };
  const notices: Array<{ to: string; subject: string; text: string }> = [];
  const codes = new Map<string, string>();

  const t = (name: string) => `"${schema}"."${name}"`;
  const count = async (table: string, where: string, args: unknown[]) =>
    Number(
      (
        await admin.query(
          `SELECT count(*) AS n FROM ${t(table)} WHERE ${where}`,
          args,
        )
      )[0].n,
    );
  const sent = (to: string, subject: RegExp) =>
    notices.filter((n) => n.to === to && subject.test(n.subject)).length;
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
    const call: Caller = (method, path) =>
      request(server())
        [method.toLowerCase() as 'get'](`/v1/${path}`)
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .set('x-csrf-token', csrf)
        .set('X-Corvo-Environment', 'test');
    return call;
  }

  /** A signed-up person with their own first workspace, filled with one of each resource. */
  async function newPerson(label: string) {
    const email = `${label}-${randomUUID()}@example.com`;
    const { user } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(email);
    await app.get(PasswordlessWorkspaceService).ensureWorkspace(user);
    return user;
  }

  async function fill(owner: AuthUser) {
    const member = await newPerson('member');
    await app.get(MembershipService).create({
      authUserId: member.id,
      tenantId: owner.id,
      // An admin who is not the owner: the permission is not enough.
      role: 'admin',
    });
    await admin.query(
      `DELETE FROM ${t('tenant_settings')} WHERE tenant_id = $1`,
      [owner.id],
    );
    const ids = await seedWorkspaceResources(
      admin,
      schema,
      owner.id,
      owner.id,
      member.id,
    );
    await addOtherTenantRows(owner.id, ids);
    objects.add(`${owner.id}/test/invoices/${ids.nfse}/invoice.xml`);
    objects.add(`${owner.id}/invoices/${ids.nfse}/invoice.pdf`);
    objects.add(`${owner.id}/live/nfe/${ids.nfe}/nfe.xml`);
    objects.add(`imports/${owner.id}/test/${ids.import}`);
    await admin.query(
      `UPDATE ${t('tenant_billing')} SET stripe_customer_id = $2 WHERE tenant_id = $1`,
      [owner.id, `cus_${owner.id}`],
    );
    return { ids, member };
  }

  /** The tables the shared fixture leaves empty, including those with no cascade. */
  async function addOtherTenantRows(tenantId: string, ids: WorkspaceResources) {
    await admin.query(
      `INSERT INTO ${t('billing_usage_periods')} (tenant_id, plan_slug, period_start, period_end, included) VALUES ($1, 'free', '2026-01-01', '2026-02-01', 5)`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO ${t('checkout_failures')} (tenant_id, provider, kind) VALUES ($1, 'woovi', 'plan')`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO ${t('nfe_number_sequences')} (company_id, tenant_id, model, series, current_number) VALUES ($1, $2, 55, 1, 3)`,
      [ids.company, tenantId],
    );
    await admin.query(
      `INSERT INTO ${t('integration_events')} (tenant_id, connection_id, operation_id, provider, environment, external_account_id, delivery_id, external_type, payload_enc)
       VALUES ($1, $2, $3, 'stripe', 'test', 'acct', $4, 'x', 'x')`,
      [tenantId, ids.connection, ids.operation, randomUUID()],
    );
    await admin.query(
      `INSERT INTO ${t('webhook_events')} (id, tenant_id, provider, provider_event_id, event_type, payload_sha256, status, available_at, received_at)
       VALUES ($1, $2, 'stripe', $3, 'x', repeat('a', 64), 'processed', now(), now())`,
      [randomUUID(), tenantId, randomUUID()],
    );
    await admin.query(
      `INSERT INTO ${t('payment_intents')} (id, tenant_id, provider, provider_ref, kind, units, amount_cents, paid_cents, status, paid_at)
       VALUES ($1, $2, 'woovi', $3, 'avulso', 10, 990, 990, 'paid', now())`,
      [randomUUID(), tenantId, randomUUID()],
    );
    const snapshot = `INSERT INTO ${t('invoice_fiscal_snapshots')}`;
    const columns: Array<{ column_name: string; data_type: string }> =
      await admin.query(
        `SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = 'invoice_fiscal_snapshots' AND is_nullable = 'NO' AND column_default IS NULL`,
        [schema],
      );
    const values: Record<string, unknown> = {
      invoice_id: ids.nfse,
      tenant_id: tenantId,
      company_id: ids.company,
      tax_regime: 'MEI',
    };
    for (const { column_name, data_type } of columns)
      values[column_name] ??=
        data_type === 'jsonb'
          ? '{}'
          : data_type.startsWith('timestamp') || data_type === 'date'
            ? new Date()
            : data_type === 'integer' || data_type === 'numeric'
              ? 1
              : data_type === 'uuid'
                ? randomUUID()
                : 'x';
    await admin.query(
      `${snapshot} (${Object.keys(values).join(',')}) VALUES (${Object.keys(
        values,
      )
        .map((_, i) => `$${i + 1}`)
        .join(',')})`,
      Object.values(values),
    );
  }

  async function confirmation(
    call: Caller,
    user: AuthUser,
    target: 'workspace' | 'account',
  ) {
    // Each test asks for its own codes: the request throttle and the resend cooldown start over.
    const keys = await redis.keys(`${schema}*`);
    if (keys.length) await redis.del(...keys);
    const status = await call('GET', 'account-deletion').expect(200);
    const issued = await call('POST', 'account-deletion/code')
      .send({ target })
      .expect(200);
    return {
      name: status.body.data.workspace.confirmName as string,
      challengeId: issued.body.data.challengeId as string,
      code: codes.get(user.email)!,
    };
  }

  async function requestDeletion(
    call: Caller,
    user: AuthUser,
    target: 'workspace' | 'account',
  ) {
    const body = await confirmation(call, user, target);
    return call('POST', `account-deletion/${target}`).send(body).expect(200);
  }

  const insertInvoice = (tenantId: string, companyId: string) =>
    admin.query(
      `INSERT INTO ${t('nfse_invoices')} (id, company_id, tenant_id, environment, status, customer_snapshot, service_snapshot, tax_snapshot, amount, competence_date, dps_series, dps_number)
       VALUES ($1, $2, $3, 'test', 'queued', '{}', '{}', '{}', 1, '2026-09-01', '1', 99)`,
      [randomUUID(), companyId, tenantId],
    );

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
    const [owner]: Array<{ role: string }> = await admin.query(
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
        `migration_role=${owner.role}`,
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
    storage = new S3DocumentStorage(new ConfigService({}), s3 as never);
    const { AppModule } = require('@/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(db)
      .overrideProvider(DOCUMENT_STORAGE)
      .useValue(storage)
      .overrideProvider(BillingProvider)
      .useValue(stripe)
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
      storage,
      new ConfigService({}),
    );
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

  it('handles every table that carries a tenant id', async () => {
    const rows: Array<{ table_name: string }> = await admin.query(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = $1 AND column_name = 'tenant_id'`,
      [schema],
    );
    const handled = [
      ...PURGED_TENANT_TABLES,
      ...CASCADED_TENANT_TABLES,
      ...RETAINED_TENANT_TABLES,
    ];
    // A new table: erase it in `domain/tenant-tables.ts`, or say why it outlives the workspace.
    expect(rows.map((r) => r.table_name).sort()).toEqual([...handled].sort());
    expect(await entityDrift(admin)).toEqual([]);
  });

  describe('a workspace', () => {
    let owner: AuthUser;
    let other: AuthUser;
    let a: WorkspaceResources;
    let b: WorkspaceResources;
    let member: AuthUser;
    let call: Caller;
    let memberCall: Caller;
    let apiKey: string;

    beforeAll(async () => {
      owner = await newPerson('owner');
      other = await newPerson('other');
      ({ ids: a, member } = await fill(owner));
      ({ ids: b } = await fill(other));
      apiKey = (
        await app.get(ApiKeyService).create(
          {
            activeTenantId: owner.id,
            principalType: 'tenant_member',
            role: 'admin',
            permissions: [],
          } as unknown as AuthContext,
          { name: 'k', environment: 'test', scope: 'full_access' },
        )
      ).plaintext;
      call = await signIn(owner.id, owner.id);
      memberCall = await signIn(owner.id, member.id);
    }, 60_000);

    it('can only be deleted by its owner, signed in to the dashboard', async () => {
      const body = { name: 'x', challengeId: randomUUID(), code: '123456' };
      const refused = await memberCall('POST', 'account-deletion/workspace')
        .send(body)
        .expect(403);
      expect(refused.body.code).toBe('ERROR_WORKSPACE_OWNER_REQUIRED');
      for (const [header, value] of [
        ['x-api-key', apiKey],
        ['Authorization', `Bearer ${createHash('sha256').digest('hex')}`],
      ]) {
        const answer = await request(server())
          .post('/v1/account-deletion/workspace')
          .set(header, value)
          .send(body);
        expect([401, 403]).toContain(answer.status);
      }
      expect(
        await count('tenants', 'deletion_scheduled_at IS NOT NULL', []),
      ).toBe(0);
    });

    it('asks for the name and for the code', async () => {
      const good = await confirmation(call, owner, 'workspace');
      const wrongName = await call('POST', 'account-deletion/workspace')
        .send({ ...good, name: 'another' })
        .expect(400);
      expect(wrongName.body.code).toBe('ERROR_DELETION_NAME_MISMATCH');
      const wrongCode = await call('POST', 'account-deletion/workspace')
        .send({ ...good, code: good.code === '000000' ? '111111' : '000000' })
        .expect(400);
      expect(wrongCode.body.code).toBe('ERROR_DELETION_CODE_INVALID');
      // A code for the account does not delete the workspace.
      const forAccount = await confirmation(call, owner, 'account');
      await call('POST', 'account-deletion/workspace')
        .send(forAccount)
        .expect(400);
    });

    it('turns off what acts on its own, and becomes read-only', async () => {
      // Already in the queue when the deletion is asked.
      await insertInvoice(owner.id, a.company);
      const answer = await requestDeletion(call, owner, 'workspace');
      expect(answer.body.data.workspace.scope).toBe('workspace');

      expect(await count('api_keys', 'tenant_id = $1', [owner.id])).toBe(0);
      expect(
        await count(
          'mcp_connections',
          'tenant_id = $1 AND revoked_at IS NULL',
          [owner.id],
        ),
      ).toBe(0);
      expect(
        await count(
          'invoice_schedules',
          "tenant_id = $1 AND status = 'active'",
          [owner.id],
        ),
      ).toBe(0);
      expect(
        await count(
          'integration_connections',
          "tenant_id = $1 AND state = 'active'",
          [owner.id],
        ),
      ).toBe(0);
      expect(stripe.scheduleChange).toHaveBeenCalledWith(
        `sub_cus_${owner.id}`,
        'free',
      );
      expect(sent(owner.email, /agendada/)).toBe(1);
      // The undo of a workspace lives on its own tab of Configurações.
      expect(
        notices.find((n) => n.to === owner.email && /agendada/.test(n.subject))!
          .text,
      ).toContain('/app/settings/workspace');
      expect(
        await count(
          'account_audit_events',
          "tenant_id = $1 AND action = 'workspace.deletion_requested'",
          [owner.id],
        ),
      ).toBe(1);

      const write = await call('PATCH', 'workspaces/current')
        .send({ name: 'Novo nome' })
        .expect(409);
      expect(write.body.code).toBe('ERROR_WORKSPACE_PENDING_DELETION');
      await call('POST', 'auth/api-keys')
        .send({ name: 'x', scope: 'read_only', environment: 'test' })
        .expect(409);
      await call('GET', `invoices/${a.nfse}`).expect(200);
      await expect(insertInvoice(owner.id, a.company)).rejects.toThrow(
        'workspace_pending_deletion',
      );
      // A revoked assistant connection cannot be reopened either.
      await expect(
        admin.query(
          `UPDATE ${t('mcp_connections')} SET revoked_at = NULL WHERE tenant_id = $1`,
          [owner.id],
        ),
      ).rejects.toThrow('workspace_pending_deletion');
      // What was already under way goes on to the end.
      await admin.query(
        `UPDATE ${t('nfse_invoices')} SET status = 'processing' WHERE tenant_id = $1 AND status = 'queued'`,
        [owner.id],
      );
      // The other workspace goes on issuing.
      await insertInvoice(other.id, b.company);

      const again = await call('POST', 'account-deletion/workspace')
        .send({ name: 'x', challengeId: randomUUID(), code: '123456' })
        .expect(409);
      expect(again.body.code).toBe('ERROR_DELETION_ALREADY_REQUESTED');
      expect(sent(owner.email, /agendada/)).toBe(1);
    });

    it('can be undone within the period, turning nothing back on', async () => {
      await call('DELETE', 'account-deletion/workspace').expect(200);
      await call('PATCH', 'workspaces/current')
        .send({ name: 'De volta' })
        .expect(200);
      expect(await count('api_keys', 'tenant_id = $1', [owner.id])).toBe(0);
      expect(
        await count(
          'invoice_schedules',
          "tenant_id = $1 AND status = 'active'",
          [owner.id],
        ),
      ).toBe(0);
      await job.run(new Date(Date.now() + 40 * DAY));
      expect(await count('tenants', 'id = $1', [owner.id])).toBe(1);
    });

    it('warns once, three days before', async () => {
      await requestDeletion(call, owner, 'workspace');
      await job.run(new Date(Date.now() + 20 * DAY));
      expect(sent(owner.email, /Faltam/)).toBe(0);
      await job.run(new Date(Date.now() + 28 * DAY));
      await job.run(new Date(Date.now() + 29 * DAY));
      expect(sent(owner.email, /Faltam/)).toBe(1);
      expect(await count('tenants', 'id = $1', [owner.id])).toBe(1);
    });

    it('keeps the workspace when the storage fails, then erases only it', async () => {
      const untouched = await snapshotWorkspace(admin, schema, other.id);
      const due = new Date(Date.now() + 31 * DAY);
      refuseDeletes = true;
      await job.run(due);
      expect(await count('tenants', 'id = $1', [owner.id])).toBe(1);
      expect(await count('nfse_invoices', 'tenant_id = $1', [owner.id])).toBe(
        2,
      );
      // Past the point of no return: files may already be gone.
      const late = await call('DELETE', 'account-deletion/workspace').expect(
        409,
      );
      expect(late.body.code).toBe('ERROR_DELETION_NOT_REVERSIBLE');

      refuseDeletes = false;
      await job.run(due);
      await job.run(due);

      expect(await count('tenants', 'id = $1', [owner.id])).toBe(0);
      for (const table of [...PURGED_TENANT_TABLES, ...CASCADED_TENANT_TABLES])
        expect([
          table,
          await count(table, 'tenant_id = $1', [owner.id]),
        ]).toEqual([table, 0]);
      expect([...objects].filter((key) => key.includes(owner.id))).toHaveLength(
        0,
      );
      expect([...objects].filter((key) => key.includes(other.id))).toHaveLength(
        4,
      );
      expect(await snapshotWorkspace(admin, schema, other.id)).toEqual(
        untouched,
      );
      expect(stripe.cancelNow).toHaveBeenCalledWith(`sub_cus_${owner.id}`);
      expect(
        await count('retained_payments', 'tenant_id = $1', [owner.id]),
      ).toBe(1);
      const [claim] = await admin.query(
        `SELECT email_key FROM ${t('free_note_claims')} WHERE tenant_id = $1`,
        [owner.id],
      );
      expect(claim.email_key).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(sent(owner.email, /concluída/)).toBe(1);
      expect(await count('deletion_notices', 'email IS NOT NULL', [])).toBe(0);
    });

    it('either undoes or erases when both happen together', async () => {
      const person = await newPerson('race');
      const session = await signIn(person.id, person.id);
      await requestDeletion(session, person, 'workspace');
      await admin.query(
        `UPDATE ${t('tenants')} SET deletion_scheduled_at = now() + interval '1 second' WHERE id = $1`,
        [person.id],
      );
      // The person is still within the period; the job runs as if it had just ended.
      const [undo, erased] = await Promise.all([
        session('DELETE', 'account-deletion/workspace').then((r) => r.status),
        job.purgeWorkspace(person.id, new Date(Date.now() + 5_000)),
      ]);
      const exists = await count('tenants', 'id = $1', [person.id]);
      // 403: the workspace was erased before the request to undo was authenticated.
      expect([
        [200, false, 1],
        [409, true, 0],
        [403, true, 0],
      ]).toContainEqual([undo, erased, exists]);
    });
  });

  describe('an account', () => {
    let person: AuthUser;
    let host: AuthUser;
    let call: Caller;

    beforeAll(async () => {
      person = await newPerson('leaving');
      host = await newPerson('host');
      await app.get(MembershipService).create({
        authUserId: person.id,
        tenantId: host.id,
        role: 'developer',
      });
      // A commission someone else earned from this person, and one of their own.
      for (const [referrer, referred] of [
        [host.id, person.id],
        [person.id, host.id],
      ]) {
        const [referral] = await admin.query(
          `INSERT INTO ${t('referrals')} (referrer_user_id, referred_user_id) VALUES ($1, $2) RETURNING id`,
          [referrer, referred],
        );
        await admin.query(
          `INSERT INTO ${t('referral_commissions')} (referral_id, referrer_user_id, referred_user_id, payment_intent_id, kind, base_cents, first_percent, recurring_percent, amount_cents, paid_at, available_at)
           VALUES ($1, $2, $3, $4, 'avulso', 1000, 30, 10, 100, now(), now())`,
          [referral.id, referrer, referred, randomUUID()],
        );
      }
      call = await signIn(person.id, person.id);
    }, 60_000);

    it('marks the workspaces the person owns and no other, and can be undone', async () => {
      await requestDeletion(call, person, 'account');
      expect(
        await count('tenants', "id = $1 AND deletion_scope = 'account'", [
          person.id,
        ]),
      ).toBe(1);
      expect(
        await count('tenants', 'id = $1 AND deletion_scheduled_at IS NULL', [
          host.id,
        ]),
      ).toBe(1);
      expect(sent(person.email, /agendada/)).toBe(1);
      expect(
        notices.find(
          (n) => n.to === person.email && /agendada/.test(n.subject),
        )!.text,
      ).not.toContain('/app/settings/workspace');
      const create = await call('POST', 'workspaces')
        .set('Idempotency-Key', randomUUID())
        .send({ name: 'Outro' })
        .expect(409);
      expect(create.body.code).toBe('ERROR_ACCOUNT_DELETION_PENDING');

      await call('DELETE', 'account-deletion/account').expect(200);
      expect(
        await count('tenants', 'id = $1 AND deletion_scheduled_at IS NULL', [
          person.id,
        ]),
      ).toBe(1);
    });

    it('erases the owned workspaces and the login, and leaves the rest', async () => {
      await requestDeletion(call, person, 'account');
      await job.run(new Date(Date.now() + 28 * DAY));
      await job.run(new Date(Date.now() + 28 * DAY));
      expect(sent(person.email, /Faltam/)).toBe(1);

      await job.run(new Date(Date.now() + 31 * DAY));
      await job.run(new Date(Date.now() + 31 * DAY));

      expect(await count('auth_users', 'id = $1', [person.id])).toBe(0);
      expect(await count('tenants', 'id = $1', [person.id])).toBe(0);
      expect(await count('tenants', 'id = $1', [host.id])).toBe(1);
      expect(
        await count('tenant_memberships', 'auth_user_id = $1', [person.id]),
      ).toBe(0);
      expect(
        await count('referral_commissions', 'referrer_user_id = $1', [host.id]),
      ).toBe(1);
      expect(
        await count('referral_commissions', 'referrer_user_id = $1', [
          person.id,
        ]),
      ).toBe(0);
      expect(sent(person.email, /concluída/)).toBe(1);

      // Signing up again with the same address gets no welcome notes.
      const { user } = await app
        .get(AuthIdentityService)
        .findOrCreateUserByMagicLink(person.email);
      await app.get(PasswordlessWorkspaceService).ensureWorkspace(user);
      expect(
        await count('credit_transactions', 'tenant_id = $1', [user.id]),
      ).toBe(0);
    });
  });
});
