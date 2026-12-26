/* eslint-disable @typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-argument,@typescript-eslint/no-require-imports */
import { randomBytes, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { DataSource } from 'typeorm';
import request from 'supertest';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '@/infra/database/testing/restricted-runtime-database';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  configureHttpGlobalPrefix,
  configureHttpTransport,
} from '@/bootstrap-http';
import { createValidationPipe } from '@/shared/http/validation-pipe';
import { PURGED_TENANT_TABLES } from '@/modules/account-deletion/domain/tenant-tables';
import { FiscalWebhookPublisher } from '@/modules/fiscal-core/application/fiscal-webhook.publisher';
import { InvoiceWebhookPublisher } from '@/modules/invoice/application/invoice-webhook.publisher';
import { WebhookOutboxService } from '@/modules/webhooks-config/application/webhook-outbox.service';
import { IWebhookConfigRepository } from '@/modules/webhooks-config/domain/webhook-config.repository';
import { WebhookDispatcherAdapter } from '@/modules/webhooks-config/infra/webhook-dispatcher.adapter';
import { API_KEY_ENDPOINT } from './api-key-endpoint.decorator';
import { PUBLIC_ROUTE_KEY } from './application/public-route.decorator';
import { ApiKeyService } from './application/api-key.service';
import { AuthIdentityService } from './application/auth-identity.service';
import { MembershipService } from './application/membership.service';
import { CookieSessionService } from './application/cookie-session.service';
import { CookiePolicyService } from './application/cookie-policy.service';
import type { AuthContext } from './auth-context';
import type { ApiKeyScope } from './domain/api-key';
import {
  MARKER,
  seedWorkspaceResources,
  snapshotWorkspace,
  type WorkspaceResources,
} from './testing/two-workspaces.fixture';
import {
  allRoutes,
  DOCUMENT_ROUTES,
  OTHER_ROUTES,
  TENANT_ROUTES,
  type TenantRoute,
} from './testing/workspace-routes';

const url = localTestDatabaseUrl();
const redisUrl = process.env.RATE_LIMIT_TEST_REDIS_URL;
const describeReal = url && redisUrl ? describe : describe.skip;
const ORIGIN = 'http://localhost:3000';
const HEADER = 'Corvo-Workspace';

type Call = ReturnType<ReturnType<typeof request>['get']>;
type Caller = (method: string, path: string, workspace?: string) => Call;

describeReal('workspaces through the public API', () => {
  let database: RestrictedRuntimeDatabase;
  let admin: DataSource;
  let db: DataSource;
  let schema: string;
  let app: NestExpressApplication;
  const previousEnv = { ...process.env };

  const payer = randomUUID();
  /** Another account, with its own plan. */
  const stranger = randomUUID();
  /** A second workspace of the same owner, with a plan of its own. */
  const ownPlan = randomUUID();
  let ownerId: string;
  let workspaceA: string;
  let workspaceB: string;
  let a: WorkspaceResources;
  let payerKey: Caller;
  let liveKey: Caller;
  let sharedKey: Caller;
  let strangerKey: Caller;

  const server = (): Server => app.getHttpServer();
  const t = (name: string) => database.table(name);
  const sql = <T = any>(text: string, args: unknown[] = []): Promise<T[]> =>
    admin.query(text, args);

  async function newUser(label: string) {
    const { user } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(`${label}-${randomUUID()}@example.com`);
    return user.id;
  }

  async function makeWorkspace(id: string, userId: string, planSlug: string) {
    await sql(
      `INSERT INTO ${t('tenants')} (id, owner_user_id, name, plan_id)
       VALUES ($1, $2, $3, (SELECT id FROM ${t('plans')} WHERE slug = $4))`,
      [id, userId, `ws-${planSlug}`, planSlug],
    );
    await sql(
      `INSERT INTO ${t('tenant_billing')} (tenant_id, billing_email, current_period_start, current_period_end, paid_until, stripe_status)
       VALUES ($1, $2, now() - interval '1 day', now() + interval '29 days', $3, $4)`,
      [
        id,
        'billing@example.com',
        planSlug === 'free' ? null : new Date(Date.now() + 30 * 86_400_000),
        planSlug === 'free' ? null : 'active',
      ],
    );
    await app
      .get(MembershipService)
      .create({ authUserId: userId, tenantId: id, role: 'admin' });
  }

  async function apiKey(
    tenantId: string,
    options: {
      scope?: ApiKeyScope;
      environment?: 'test' | 'live';
      name?: string;
    } = {},
  ): Promise<Caller> {
    const { plaintext } = await app.get(ApiKeyService).create(
      {
        activeTenantId: tenantId,
        principalType: 'tenant_member',
        role: 'admin',
        permissions: [],
      } as unknown as AuthContext,
      {
        name: options.name ?? 'integration',
        environment: options.environment ?? 'test',
        scope: options.scope ?? 'full_access',
      },
    );
    return (method, path, workspace) => {
      const call = request(server())
        [method.toLowerCase() as 'get'](`/v1/${path}`)
        .set('x-api-key', plaintext);
      return workspace === undefined ? call : call.set(HEADER, workspace);
    };
  }

  async function create(body: object, caller: Caller = payerKey) {
    return caller('POST', 'workspaces').send(body);
  }

  beforeAll(async () => {
    database = await createRestrictedRuntimeDatabase(url!, 'apiws');
    ({ admin, schema } = database);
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
      NFSE_PROXY_MODE_ENABLED: 'true',
      RATE_LIMIT_AUTHENTICATED: '100000',
      RATE_LIMIT_API_KEY_TOTAL: '100000',
      RATE_LIMIT_PUBLIC: '100000',
      RATE_LIMIT_PRE_AUTH: '100000',
      RATE_LIMIT_TENANT: '100000',
    });
    // The application gets a pool of its own, as the restricted role: requests run concurrently.
    const { DataSource: Source } = require('typeorm');
    const restricted = database.runtime.options as { url: string };
    db = await new Source(
      createTypeOrmOptions({
        url: restricted.url,
        schema,
        ssl: false,
        logging: false,
      }),
    ).initialize();
    installRlsConnectionScope(db);
    const { AppModule } = require('@/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(require('typeorm').DataSource)
      .useValue(db)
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

    ownerId = await newUser('owner');
    const strangerId = await newUser('stranger');
    await makeWorkspace(payer, ownerId, 'equipe');
    await makeWorkspace(ownPlan, ownerId, 'equipe');
    await makeWorkspace(stranger, strangerId, 'equipe');
    payerKey = await apiKey(payer, { name: 'payer secret name' });
    liveKey = await apiKey(payer, { environment: 'live' });
    strangerKey = await apiKey(stranger);

    const first = await create({ name: 'Cliente A', externalId: 'a' });
    if (first.status !== 201) throw new Error(JSON.stringify(first.body));
    workspaceA = first.body.data.id;
    workspaceB = (await create({ name: 'Cliente B', externalId: 'b' })).body
      .data.id;
    a = await seedWorkspaceResources(
      admin,
      schema,
      workspaceA,
      ownerId,
      await newUser(MARKER),
    );
    sharedKey = await apiKey(workspaceA);
    // Office mode on, so its certificate routes look the id up.
    await sql(
      `INSERT INTO ${t('tenant_settings')} (tenant_id, proxy_mode) VALUES ($1, true), ($2, true)`,
      [payer, workspaceB],
    );
  }, 180_000);

  afterAll(async () => {
    await app?.close().catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
    await database?.close();
    process.env = previousEnv;
  }, 60_000);

  describe('every route registered for API keys', () => {
    const metadata = (key: string, handler: object, controller: object) =>
      Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller);

    const keyRoutes = () =>
      allRoutes(
        app,
        (handler, controller) =>
          Boolean(metadata(API_KEY_ENDPOINT, handler, controller)) &&
          !metadata(PUBLIC_ROUTE_KEY, handler, controller),
      );

    const concrete = (route: string) => {
      const [method, template] = route.split(' ');
      return { method, path: template.replace(/:[A-Za-z]+/g, randomUUID()) };
    };

    const onWorkspaces = (route: string) => /^\S+ workspaces(\/|$)/.test(route);

    async function expectEvery(
      caller: Caller,
      header: string,
      expected: (route: string) => [number, string],
    ) {
      const routes = keyRoutes();
      expect(routes.length).toBeGreaterThan(100);
      const failures: string[] = [];
      for (const route of routes) {
        const { method, path } = concrete(route);
        const response = await caller(method, path, header);
        const [status, code] = expected(route);
        if (response.status !== status || response.body.code !== code)
          failures.push(
            `${route} -> ${response.status} ${response.body.code as string}`,
          );
      }
      expect(failures).toEqual([]);
    }

    const notFound = (route: string): [number, string] =>
      onWorkspaces(route)
        ? [400, 'ERROR_WORKSPACE_HEADER_NOT_ALLOWED']
        : [404, 'ERROR_WORKSPACE_NOT_FOUND'];

    it('refuses the workspace of another account', async () => {
      await expectEvery(payerKey, stranger, notFound);
    }, 120_000);

    it('refuses an unknown id', async () => {
      await expectEvery(payerKey, randomUUID(), notFound);
    }, 120_000);

    it('refuses a malformed id', async () => {
      await expectEvery(payerKey, 'not-a-workspace', notFound);
    }, 120_000);

    it('refuses a restricted key before looking anything up', async () => {
      for (const scope of [
        'invoices_read_write',
        'invoices_issue',
        'invoices_view',
      ] as const)
        await expectEvery(await apiKey(payer, { scope }), workspaceA, () => [
          403,
          'ERROR_WORKSPACE_KEY_NOT_ALLOWED',
        ]);
    }, 240_000);

    it('does not let the key of a shared workspace name its payer', async () => {
      await expectEvery(sharedKey, payer, notFound);
      await expectEvery(sharedKey, workspaceB, notFound);
    }, 180_000);

    it('refuses the other ways of not being a workspace of the plan', async () => {
      const erased = (await create({ name: 'Apagada' })).body.data.id as string;
      await sql(
        `UPDATE ${t('tenants')} SET deletion_requested_at = now(), deletion_scheduled_at = now(), deletion_started_at = now() WHERE id = $1`,
        [erased],
      );
      for (const value of [
        ownPlan,
        erased,
        `${workspaceA}, ${workspaceA}`,
        `${workspaceA},${workspaceB}`,
        '',
      ]) {
        const response = await payerKey('GET', 'companies', value);
        expect([value, response.status, response.body.code]).toEqual([
          value,
          404,
          'ERROR_WORKSPACE_NOT_FOUND',
        ]);
        expect(response.headers['corvo-workspace']).toBeUndefined();
      }
    });
  });

  describe('resources of one workspace', () => {
    const idRoutes = () =>
      Object.entries(TENANT_ROUTES).filter(([key]) => {
        if (key.split(' ')[1].startsWith('workspaces')) return false;
        const [method, path] = key.split(' ');
        return allRoutes(app, (handler, controller) =>
          Boolean(
            Reflect.getMetadata(API_KEY_ENDPOINT, handler) ??
            Reflect.getMetadata(API_KEY_ENDPOINT, controller),
          ),
        ).includes(`${method} ${path}`);
      });

    const send = (
      caller: Caller,
      key: string,
      route: TenantRoute,
      ids: WorkspaceResources,
      workspace?: string,
    ) => {
      const [method, template] = key.split(' ');
      const values = route.params(ids);
      let next = 0;
      const path = template.replace(/:[A-Za-z]+/g, () =>
        encodeURIComponent(String(values[next++])),
      );
      const pending = caller(
        method,
        route.query ? `${path}?${route.query}` : path,
        workspace,
      ).set('Idempotency-Key', randomUUID().replaceAll('-', ''));
      if (route.upload)
        return pending
          .field('password', 'x')
          .attach('file', Buffer.from('not a certificate'), 'a.pfx');
      return route.body ? pending.send(route.body(ids)) : pending;
    };

    it('covers every API-key route with a parameter', () => {
      const unclassified = allRoutes(app, (handler, controller) =>
        Boolean(
          Reflect.getMetadata(API_KEY_ENDPOINT, handler) ??
          Reflect.getMetadata(API_KEY_ENDPOINT, controller),
        ),
      ).filter(
        (route) =>
          route.includes(':') && !TENANT_ROUTES[route] && !OTHER_ROUTES[route],
      );
      expect(unclassified).toEqual([]);
      expect(idRoutes().length).toBeGreaterThan(50);
    });

    it('serves them through the header of the workspace that owns them', async () => {
      const failures: string[] = [];
      for (const [key, route] of idRoutes()) {
        if (!route.ownerReads) continue;
        const response = await send(payerKey, key, route, a, workspaceA);
        if (
          response.status !== 200 ||
          response.headers['corvo-workspace'] !== workspaceA
        )
          failures.push(
            `${key} -> ${response.status} ${response.body.code as string}`,
          );
      }
      expect(failures).toEqual([]);
    }, 120_000);

    it.each([
      ['with the header of another workspace', () => workspaceB],
      ['without the header', () => undefined],
    ])(
      'answers 404 %s and changes nothing',
      async (_label, workspace) => {
        const before = await snapshotWorkspace(admin, schema, workspaceA);
        const cases = [
          ...idRoutes().map(([key, route]) => [key, route, a] as const),
          ...idRoutes()
            .filter(([key]) => DOCUMENT_ROUTES.includes(key))
            .flatMap(([key, route]) =>
              [a.nfe, a.nfce].map(
                (id) => [key, route, { ...a, nfse: id, nfe: id }] as const,
              ),
            ),
        ];
        const failures: string[] = [];
        for (const [key, route, ids] of cases) {
          const response = await send(payerKey, key, route, ids, workspace());
          if (
            response.status !== 404 ||
            JSON.stringify(response.body).includes(`${MARKER} `)
          )
            failures.push(
              `${key} -> ${response.status} ${JSON.stringify(response.body).slice(0, 160)}`,
            );
        }
        expect(failures).toEqual([]);
        expect(await snapshotWorkspace(admin, schema, workspaceA)).toEqual(
          before,
        );
      },
      180_000,
    );

    it('never mixes lists', async () => {
      const lists = [
        'companies',
        'certificates',
        'invoices',
        'invoices?type=all',
        'invoices/overview',
        'customers',
        'credits/history',
        'webhooks',
        'webhooks/deliveries?hours=720',
        'imports',
        'schedules',
        'integrations/connections',
        'integrations/operations',
      ];
      for (const path of lists) {
        for (const workspace of [workspaceB, undefined]) {
          const response = await payerKey('GET', path, workspace);
          expect([path, response.status]).toEqual([path, 200]);
          expect(JSON.stringify(response.body)).not.toContain(MARKER);
          expect(response.headers['corvo-workspace']).toBe(workspace ?? payer);
        }
      }
      const own = await payerKey('GET', 'companies', workspaceA);
      expect(JSON.stringify(own.body)).toContain(MARKER);
    });

    it('creates under the workspace of the header', async () => {
      const created = await payerKey(
        'POST',
        `companies/${a.company}/service-favorites`,
        workspaceA,
      ).send({
        label: 'Via cabeçalho',
        description: 'Serviço',
        serviceCode: '010601',
      });
      expect(created.status).toBe(201);
      const rows = await sql(
        `SELECT tenant_id FROM ${t('service_favorites')} WHERE label = 'Via cabeçalho'`,
      );
      expect(rows).toEqual([{ tenant_id: workspaceA }]);
    });

    it('keeps the same CNPJ apart in two workspaces', async () => {
      await sql(
        `INSERT INTO ${t('nfse_companies')} (id, tenant_id, legal_name, tax_id, municipality_code, environment, status)
         VALUES ($1, $2, 'Empresa de B', '11222333000181', '3550308', 'test', 'ready')`,
        [randomUUID(), workspaceB],
      );
      const names = async (workspace: string) =>
        (await payerKey('GET', 'companies', workspace)).body.data.map(
          (company: { legalName: string }) => company.legalName,
        );
      expect(await names(workspaceA)).toEqual([`${MARKER} Ltda`]);
      expect(await names(workspaceB)).toEqual(['Empresa de B']);
    });

    it('keeps interleaved concurrent requests of one key apart', async () => {
      const workspaces = [workspaceA, workspaceB, undefined];
      const send = async (index: number) => {
        const workspace = workspaces[index % 3];
        const response = await payerKey('GET', 'companies', workspace);
        return [
          index % 3,
          response.status,
          JSON.stringify(response.body),
        ] as const;
      };
      // In waves: enough to share the pool across workspaces, few enough that a slow machine
      // does not run out of the time a connection has to open while keys are being checked.
      const answers: Awaited<ReturnType<typeof send>>[] = [];
      for (let wave = 0; wave < 8; wave += 1)
        answers.push(
          ...(await Promise.all(
            Array.from({ length: 9 }, (_, i) => send(wave * 9 + i)),
          )),
        );
      expect(answers).toHaveLength(72);
      for (const [which, status, body] of answers) {
        expect(status).toBe(200);
        expect(body.includes(MARKER)).toBe(which === 0);
        expect(body.includes('Empresa de B')).toBe(which === 1);
      }
    }, 60_000);

    it('lets the key decide test or live', async () => {
      const test = await payerKey('GET', `invoices/${a.nfse}`, workspaceA);
      expect(test.status).toBe(200);
      const live = await liveKey('GET', `invoices/${a.nfse}`, workspaceA);
      expect([403, 404]).toContain(live.status);
      const list = await liveKey('GET', 'invoices', workspaceA);
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([]);
    });
  });

  describe('requests without the header', () => {
    it('work in the workspace of the key, as before', async () => {
      const response = await payerKey('GET', 'companies');
      expect(response.status).toBe(200);
      expect(response.body.data).toEqual([]);
      expect(response.headers['corvo-workspace']).toBe(payer);
      expect((await strangerKey('GET', 'companies')).status).toBe(200);
    });

    it('accept the id of the key itself in the header, for any scope', async () => {
      const limited = await apiKey(payer, { scope: 'invoices_view' });
      for (const caller of [payerKey, limited]) {
        const response = await caller('GET', 'invoices', payer.toUpperCase());
        expect(response.status).toBe(200);
        expect(response.headers['corvo-workspace']).toBe(payer);
      }
    });

    it('records the use on the key, in its own workspace', async () => {
      await sql(`UPDATE ${t('api_keys')} SET last_used_at = NULL`);
      await payerKey('GET', 'companies', workspaceA);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const used = await sql(
        `SELECT tenant_id FROM ${t('api_keys')} WHERE last_used_at IS NOT NULL`,
      );
      expect(used).toEqual([{ tenant_id: payer }]);
    });
  });

  describe('sessions and assistants', () => {
    async function session() {
      const created = await app.get(CookieSessionService).createSession({
        authUserId: ownerId,
        activeTenantId: payer,
        userAgent: null,
        ipHash: null,
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      const cookie = `${app.get(CookiePolicyService).name('session')}=${created.sessionToken}`;
      const csrf = app
        .get(CookieSessionService)
        .generateCsrfToken(created.session.id);
      return (method: string, path: string) =>
        request(server())
          [method.toLowerCase() as 'get'](`/v1/${path}`)
          .set('Cookie', cookie)
          .set('Origin', ORIGIN)
          .set('x-csrf-token', csrf)
          .set('X-Corvo-Environment', 'test');
    }

    it('refuses the header in a session and in an assistant call', async () => {
      const call = await session();
      for (const path of ['companies', 'workspaces/usage']) {
        const response = await call('GET', path).set(HEADER, workspaceA);
        expect([response.status, response.body.code]).toEqual([
          400,
          'ERROR_WORKSPACE_HEADER_NOT_ALLOWED',
        ]);
      }
      for (const path of ['companies', 'mcp']) {
        const response = await request(server())
          [path === 'mcp' ? 'post' : 'get'](`/v1/${path}`)
          .set('Authorization', `Bearer ${randomBytes(20).toString('hex')}`)
          .set(HEADER, workspaceA);
        expect([path, response.status]).toEqual([path, 400]);
      }
    });

    it('keeps the dashboard routes and their shapes', async () => {
      const call = await session();
      const usage = await call('GET', 'workspaces/usage');
      expect(usage.body.data).toMatchObject({ role: 'payer' });
      const limit = await call('PATCH', `workspaces/${workspaceB}`).send({
        monthlyLimit: 7,
      });
      expect(limit.body.data).toEqual({
        id: workspaceB,
        name: 'Cliente B',
        monthlyLimit: 7,
      });
      expect(
        (await call('PATCH', `workspaces/${workspaceB}`).send({})).status,
      ).toBe(400);
      expect((await call('GET', 'workspaces')).status).toBe(403);
      const created = await call('POST', 'workspaces')
        .set('Idempotency-Key', randomUUID())
        .send({ name: 'Pelo painel', billing: 'shared' });
      expect(created.status).toBe(201);
      expect(Object.keys(created.body.data)).toEqual(['id', 'name']);
      const listed = await payerKey(
        'GET',
        `workspaces/${created.body.data.id}`,
      );
      expect(listed.body.data.externalId).toBeNull();
    });
  });

  describe('webhooks of the payer', () => {
    const EVENT = 'nfse.invoice.authorized';
    let shared: string;
    let quiet: string;
    let payerHook: string;
    let ownHook: string;

    const hook = async (tenantId: string, environment: string) => {
      const id = randomUUID();
      await sql(
        `INSERT INTO ${t('webhook_configs')} (id, tenant_id, environment, url, events, secret)
         VALUES ($1, $2, $3, 'https://hooks.example.com/corvo', $4, $5)`,
        [id, tenantId, environment, `{${EVENT}}`, `secret-${id}`],
      );
      return id;
    };

    const publish = (tenantId: string, environment: 'test' | 'live' = 'test') =>
      runWithTenant(tenantId, () =>
        app.get(InvoiceWebhookPublisher).publish(
          {
            id: randomUUID(),
            tenantId,
            companyId: randomUUID(),
            environment,
            status: 'authorized',
            documentsReadyAt: null,
            emailSnapshot: null,
            lastEmailStatus: null,
          } as never,
          EVENT,
        ),
      );

    const deliveries = () =>
      sql(
        `SELECT tenant_id, webhook_config_id, workspace_id, payload->>'workspaceId' AS event_workspace
           FROM ${t('webhook_deliveries')} WHERE webhook_config_id = ANY($1) ORDER BY tenant_id = $2`,
        [[payerHook, ownHook], payer],
      );

    const clear = () =>
      sql(
        `DELETE FROM ${t('webhook_deliveries')} WHERE webhook_config_id = ANY($1)`,
        [[payerHook, ownHook]],
      );

    beforeAll(async () => {
      shared = (await create({ name: 'Com webhook' })).body.data.id;
      quiet = (await create({ name: 'Sem webhook' })).body.data.id;
      payerHook = await hook(payer, 'test');
      ownHook = await hook(shared, 'test');
    });

    beforeEach(() => clear());

    it('queues an event of a shared workspace for its own endpoint and for the payer', async () => {
      await publish(shared);
      expect(await deliveries()).toEqual([
        {
          tenant_id: shared,
          webhook_config_id: ownHook,
          workspace_id: null,
          event_workspace: shared,
        },
        {
          tenant_id: payer,
          webhook_config_id: payerHook,
          workspace_id: shared,
          event_workspace: shared,
        },
      ]);
    });

    it('reaches the payer when the shared workspace has no endpoint', async () => {
      await publish(quiet);
      expect(await deliveries()).toEqual([
        expect.objectContaining({ tenant_id: payer, workspace_id: quiet }),
      ]);
    });

    it('sends one delivery, with workspaceId, for an event of the payer itself', async () => {
      await publish(payer);
      expect(await deliveries()).toEqual([
        {
          tenant_id: payer,
          webhook_config_id: payerHook,
          workspace_id: null,
          event_workspace: payer,
        },
      ]);
    });

    it('keeps the environment of the endpoint', async () => {
      await publish(quiet, 'live');
      expect(await deliveries()).toEqual([]);
    });

    it('fans out the events of documents and of the tenant', async () => {
      const fiscal = app.get(FiscalWebhookPublisher);
      await runWithTenant(quiet, () =>
        fiscal.publishTenantEvent(quiet, 'test', EVENT, {}),
      );
      await runWithTenant(quiet, () =>
        fiscal.publish(
          {
            id: randomUUID(),
            tenantId: quiet,
            companyId: randomUUID(),
            environment: 'test',
            type: 'nfe',
          } as never,
          EVENT,
          {},
        ),
      );
      expect((await deliveries()).map((d) => d.workspace_id)).toEqual([
        quiet,
        quiet,
      ]);
    });

    it('does not fail the operation when the payer side fails', async () => {
      const configs = app.get(IWebhookConfigRepository);
      const real = configs.findByTenantIdAndEvent.bind(configs);
      const spy = jest
        .spyOn(configs, 'findByTenantIdAndEvent')
        .mockImplementation((tenantId, event, environment) =>
          tenantId === payer
            ? Promise.reject(new Error('payer lookup failed'))
            : real(tenantId, event, environment),
        );
      await expect(publish(shared)).resolves.toBeUndefined();
      spy.mockRestore();
      expect((await deliveries()).map((d) => d.tenant_id)).toEqual([shared]);
    });

    it('lets the payer list, count and retry its copy, signed with its own secret', async () => {
      await publish(quiet);
      const listed = await payerKey(
        'GET',
        `webhooks/deliveries?event_type=${EVENT}`,
      );
      expect(listed.body.data).toHaveLength(1);
      const [delivery] = listed.body.data;
      expect(delivery).toMatchObject({
        workspaceId: quiet,
        tenantId: payer,
        payload: { workspaceId: quiet },
      });
      const stats = await payerKey('GET', 'webhooks/deliveries/stats');
      expect(stats.body.total ?? stats.body.data.total).toBeGreaterThan(0);
      const retry = `webhooks/deliveries/${delivery.id as string}/retry`;
      expect((await payerKey('POST', retry, quiet)).status).toBe(404);
      await sql(
        `UPDATE ${t('webhook_deliveries')} SET status = 'failed' WHERE id = $1`,
        [delivery.id],
      );
      expect((await payerKey('POST', retry)).status).toBe(200);

      const adapter = app.get(WebhookDispatcherAdapter);
      const sign = jest.spyOn(adapter, 'sign');
      const send = jest
        .spyOn(adapter, 'send')
        .mockResolvedValue({ statusCode: 200 });
      await app.get(WebhookOutboxService).processTenant(payer);
      expect(sign).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: quiet }),
        `secret-${payerHook}`,
      );
      sign.mockRestore();
      send.mockRestore();
    });

    it('erases the copies along with the workspace', async () => {
      const doomed = (await create({ name: 'Será apagada' })).body.data
        .id as string;
      await publish(doomed);
      expect(await deliveries()).toHaveLength(1);
      // The erasure as the purge does it: the restricted role, in the workspace's own scope.
      await runWithTenant(doomed, () =>
        db.transaction(async (manager) => {
          for (const table of PURGED_TENANT_TABLES)
            await manager.query(
              `DELETE FROM ${t(table)} WHERE tenant_id = $1`,
              [doomed],
            );
          await manager.query(`DELETE FROM ${t('tenants')} WHERE id = $1`, [
            doomed,
          ]);
        }),
      );
      expect(await deliveries()).toEqual([]);
    });
  });

  describe('the workspace routes', () => {
    it('creates once per externalId, also under concurrency', async () => {
      const answers = await Promise.all(
        Array.from({ length: 8 }, () =>
          create({ name: 'Concorrente', externalId: 'same', monthlyLimit: 3 }),
        ),
      );
      expect(answers.map((r) => r.status).sort()).toEqual([
        200, 200, 200, 200, 200, 200, 200, 201,
      ]);
      expect(new Set(answers.map((r) => r.body.data.id)).size).toBe(1);
      const again = await create({ name: 'Outro nome', externalId: 'same' });
      expect(again.status).toBe(200);
      expect(again.body.data).toMatchObject({
        name: 'Concorrente',
        monthlyLimit: 3,
      });
      const [row] = await sql(
        `SELECT owner_user_id, billing_tenant_id FROM ${t('tenants')} WHERE id = $1`,
        [again.body.data.id],
      );
      expect(row).toEqual({
        owner_user_id: ownerId,
        billing_tenant_id: payer,
      });
      const keys = await sql(
        `SELECT 1 FROM ${t('api_keys')} WHERE tenant_id = $1`,
        [again.body.data.id],
      );
      expect(keys).toEqual([]);
    });

    it('answers with the public shape and honours the optional Idempotency-Key', async () => {
      const key = randomUUID();
      const first = await payerKey('POST', 'workspaces')
        .set('Idempotency-Key', key)
        .send({ name: 'Com chave' });
      expect(first.status).toBe(201);
      expect(first.body.data).toEqual({
        id: expect.any(String),
        name: 'Com chave',
        externalId: null,
        monthlyLimit: null,
        used: 0,
        remaining: null,
        createdAt: expect.any(String),
      });
      const second = await payerKey('POST', 'workspaces')
        .set('Idempotency-Key', key)
        .send({ name: 'Com chave' });
      expect([second.status, second.body.data.id]).toEqual([
        200,
        first.body.data.id,
      ]);
      // Another payer of the same owner, same key: another workspace.
      const other = await (
        await apiKey(ownPlan)
      )('POST', 'workspaces')
        .set('Idempotency-Key', key)
        .send({ name: 'Com chave' });
      expect(other.status).toBe(201);
      expect(other.body.data.id).not.toBe(first.body.data.id);
    });

    it('treats an absent and a null limit as documented', async () => {
      const id = (await create({ name: 'Limites', monthlyLimit: null })).body
        .data.id as string;
      const patch = async (body: object) =>
        (await payerKey('PATCH', `workspaces/${id}`).send(body)).body.data;
      expect(await patch({ monthlyLimit: 10 })).toMatchObject({
        monthlyLimit: 10,
        remaining: 10,
      });
      expect(await patch({ name: 'Renomeada' })).toMatchObject({
        name: 'Renomeada',
        monthlyLimit: 10,
      });
      expect(await patch({ monthlyLimit: null })).toMatchObject({
        monthlyLimit: null,
        remaining: null,
      });
      expect(await patch({ externalId: 'limites' })).toMatchObject({
        externalId: 'limites',
      });
    });

    it('refuses bad input', async () => {
      for (const body of [
        { name: 'Ok', externalId: '' },
        { name: 'Ok', externalId: 'x'.repeat(101) },
        { name: 'Ok', externalId: 'a\nb' },
        { name: 'Ok', externalId: null },
        { name: 'Ok', monthlyLimit: 0 },
        { name: 'Ok', billing: 'own' },
      ])
        expect([body, (await create(body)).status]).toEqual([body, 400]);
      const patch = await payerKey('PATCH', `workspaces/${workspaceA}`).send({
        name: null,
      });
      expect(patch.status).toBe(400);
    });

    it('refuses a taken externalId on change', async () => {
      const response = await payerKey('PATCH', `workspaces/${workspaceB}`).send(
        { externalId: 'a' },
      );
      expect([response.status, response.body.code]).toEqual([
        409,
        'ERROR_WORKSPACE_EXTERNAL_ID_TAKEN',
      ]);
    });

    it('lists the workspaces of the plan, by page and by externalId', async () => {
      const seen: string[] = [];
      let cursor = '';
      do {
        const page = await payerKey('GET', `workspaces?limit=2${cursor}`);
        expect(page.status).toBe(200);
        seen.push(...page.body.data.map((w: { id: string }) => w.id));
        cursor = page.body.pagination.hasMore
          ? `&cursor=${page.body.pagination.nextCursor as string}`
          : '';
      } while (cursor);
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).toEqual(expect.arrayContaining([workspaceA, workspaceB]));
      for (const other of [payer, ownPlan, stranger])
        expect(seen).not.toContain(other);
      const filtered = await payerKey('GET', 'workspaces?externalId=b');
      expect(filtered.body.data.map((w: { id: string }) => w.id)).toEqual([
        workspaceB,
      ]);
      expect((await strangerKey('GET', 'workspaces')).body.data).toEqual([]);
    });

    it('does not show or change the workspaces of another payer', async () => {
      for (const [method, body] of [
        ['GET', undefined],
        ['PATCH', { name: 'Invadida' }],
      ] as const) {
        const response = await strangerKey(
          method,
          `workspaces/${workspaceA}`,
        ).send(body);
        expect([response.status, response.body.code]).toEqual([
          404,
          'ERROR_WORKSPACE_NOT_FOUND',
        ]);
      }
      expect((await payerKey('GET', `workspaces/${payer}`)).status).toBe(404);
      expect((await payerKey('GET', 'workspaces/abc')).status).toBe(404);
    });

    it('gives the key of a shared workspace only itself', async () => {
      for (const [method, path] of [
        ['GET', 'workspaces'],
        ['POST', 'workspaces'],
        ['PATCH', `workspaces/${workspaceA}`],
      ]) {
        const response = await sharedKey(method, path).send(
          method === 'GET' ? undefined : { name: 'Nova' },
        );
        expect([method, response.status, response.body.code]).toEqual([
          method,
          403,
          'ERROR_WORKSPACE_PLAN_SHARED',
        ]);
      }
      expect(
        (await sharedKey('GET', `workspaces/${workspaceA}`)).body.data.id,
      ).toBe(workspaceA);
      expect((await sharedKey('GET', `workspaces/${workspaceB}`)).status).toBe(
        404,
      );
      const usage = await sharedKey('GET', 'workspaces/usage');
      expect(usage.body.data.included).toBeNull();
      expect(
        usage.body.data.workspaces.map((w: { id: string }) => w.id),
      ).toEqual([workspaceA]);
    });

    it('totals the use of the plan with a row per workspace', async () => {
      const usage = await payerKey('GET', 'workspaces/usage');
      expect(usage.status).toBe(200);
      expect(usage.body.data.included).toBeGreaterThan(0);
      expect(usage.body.data.workspaces[0]).toMatchObject({
        id: payer,
        isPrincipal: true,
      });
      expect(usage.body.data.workspaces).toContainEqual(
        expect.objectContaining({ id: workspaceA, externalId: 'a' }),
      );
    });

    it('needs a live paid plan, with a test key too', async () => {
      const free = randomUUID();
      await makeWorkspace(free, await newUser('free'), 'free');
      const response = await create({ name: 'Sem plano' }, await apiKey(free));
      expect([response.status, response.body.code]).toEqual([
        403,
        'ERROR_WORKSPACE_PLAN_REQUIRED',
      ]);
    });

    it('audits the key without telling the workspace about its payer', async () => {
      await payerKey('PATCH', `workspaces/${workspaceA}`).send({
        monthlyLimit: 50,
      });
      const [event] = await sql(
        `SELECT actor_type, actor_label FROM ${t('account_audit_events')}
          WHERE tenant_id = $1 AND action = 'workspace.limit_changed' ORDER BY occurred_at DESC LIMIT 1`,
        [workspaceA],
      );
      expect(event).toEqual({
        actor_type: 'api_key',
        actor_label: 'Chave de API',
      });
    });

    it('is read-only while the workspace or the payer waits to be erased', async () => {
      const mark = (id: string, on: boolean) =>
        sql(
          `UPDATE ${t('tenants')} SET deletion_requested_at = $2, deletion_scheduled_at = $3, deletion_scope = $4 WHERE id = $1`,
          on
            ? [id, new Date(), new Date(Date.now() + 86_400_000), 'workspace']
            : [id, null, null, null],
        );
      await mark(workspaceA, true);
      for (const response of [
        await payerKey('PATCH', `companies/${a.company}`, workspaceA).send({
          legalName: 'Outra',
        }),
        await payerKey('PATCH', `workspaces/${workspaceA}`).send({
          name: 'Outra',
        }),
      ])
        expect([response.status, response.body.code]).toEqual([
          409,
          'ERROR_WORKSPACE_PENDING_DELETION',
        ]);
      expect((await payerKey('GET', 'companies', workspaceA)).status).toBe(200);
      await mark(workspaceA, false);
      await mark(payer, true);
      const response = await create({ name: 'Tarde demais' });
      expect([response.status, response.body.code]).toEqual([
        409,
        'ERROR_WORKSPACE_PENDING_DELETION',
      ]);
      await mark(payer, false);
    });

    it('limits creation to 60 a minute per key', async () => {
      const key = await apiKey(payer);
      // The limiter counts in fixed clock minutes: start where all 61 fit in one.
      const left = 60_000 - (Date.now() % 60_000);
      if (left < 20_000)
        await new Promise((resolve) => setTimeout(resolve, left + 100));
      const statuses: number[] = [];
      for (let i = 0; i < 61; i += 1)
        statuses.push(
          (await create({ name: 'Ritmo', externalId: 'ritmo' }, key)).status,
        );
      expect(statuses.slice(0, 60)).toEqual([201, ...Array(59).fill(200)]);
      expect(statuses[60]).toBe(429);
    }, 90_000);
  });
});
