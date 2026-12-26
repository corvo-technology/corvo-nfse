/* eslint-disable @typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-argument,@typescript-eslint/no-require-imports */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { TENANT_RLS_TABLES } from '@/infra/database/rls-tables';
import {
  runWithAuthUser,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import {
  configureHttpGlobalPrefix,
  configureHttpTransport,
} from '@/bootstrap-http';
import { createValidationPipe } from '@/shared/http/validation-pipe';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '@/modules/invoice/domain/invoice.repository';
import { AuthIdentityService } from './application/auth-identity.service';
import { MembershipService } from './application/membership.service';
import { CookieSessionService } from './application/cookie-session.service';
import { CookiePolicyService } from './application/cookie-policy.service';
import { ApiKeyService } from './application/api-key.service';
import type { AuthContext } from './auth-context';
import { permissionsForTenantRole } from './domain/permission';
import {
  MARKER,
  seedWorkspaceResources,
  snapshotWorkspace,
  type WorkspaceResources,
} from './testing/two-workspaces.fixture';
import {
  DOCUMENT_ROUTES,
  OTHER_ROUTES,
  allRoutes,
  PUBLIC_ROUTES,
  routesWithParameters,
  TENANT_ROUTES,
  type TenantRoute,
} from './testing/workspace-routes';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
const redisUrl = process.env.RATE_LIMIT_TEST_REDIS_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('Isolation tests require a local _test database');
const describeReal = url && redisUrl ? describe : describe.skip;
const schema = `isolation_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const ORIGIN = 'http://localhost:3000';

const workspaceA = randomUUID();
const workspaceB = randomUUID();

type Caller = (
  method: string,
  path: string,
) => ReturnType<ReturnType<typeof request>['get']>;

describeReal('isolation between the workspaces of one account', () => {
  let admin: DataSource;
  let db: DataSource;
  let app: NestExpressApplication;
  let worker: { close(): Promise<void> } | undefined;
  const previousEnv = { ...process.env };
  /** Admin of A and B. */
  let both: { id: string; call: Caller };
  /** Admin of A only. */
  let onlyA: { id: string; call: Caller };
  /** A full access key of A. */
  let keyA: Caller;
  let keyB: Caller;
  let mcpToken: string;
  let b: WorkspaceResources;
  let before: Record<string, string>;
  let apiKeys: ApiKeyService;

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

  async function newUser(label: string) {
    const { user } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(`${label}-${randomUUID()}@example.com`);
    return user.id;
  }

  /** Authorizes the pre-registered MCP client for a member and returns its access token. */
  async function connectAssistant(userId: string, tenantId: string) {
    const { McpAuthService } = require('@/modules/mcp/mcp-auth.service');
    await admin.query(
      `UPDATE "${schema}".auth_oauth_clients SET redirect_uris = ARRAY['http://localhost:9999/callback'] WHERE id = 'corvo-mcp'`,
    );
    const verifier = randomBytes(32).toString('base64url');
    const code = await app.get(McpAuthService).createAuthorizationCode({
      clientId: 'corvo-mcp',
      userId,
      tenantId,
      redirectUri: 'http://localhost:9999/callback',
      scope: 'nfse:read nfse:write nfse:certificates billing:purchase',
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      codeChallengeMethod: 'S256',
      environment: 'test',
    });
    const token = await request(server()).post('/v1/mcp/token').send({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: 'corvo-mcp',
      redirect_uri: 'http://localhost:9999/callback',
    });
    return token.body.access_token as string;
  }

  async function apiKey(tenantId: string): Promise<Caller> {
    const { plaintext } = await apiKeys.create(
      {
        activeTenantId: tenantId,
        principalType: 'tenant_member',
        role: 'admin',
        permissions: [],
      } as unknown as AuthContext,
      { name: 'isolation', environment: 'test', scope: 'full_access' },
    );
    return (method, path) =>
      request(server())
        [method.toLowerCase() as 'get'](`/v1/${path}`)
        .set('x-api-key', plaintext);
  }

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
      NFSE_PROXY_MODE_ENABLED: 'true',
      RATE_LIMIT_AUTHENTICATED: '100000',
      RATE_LIMIT_PUBLIC: '100000',
      RATE_LIMIT_PRE_AUTH: '100000',
      RATE_LIMIT_TENANT: '100000',
    });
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
    const { AppModule } = require('@/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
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
    apiKeys = app.get(ApiKeyService);

    await admin.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1),($2)`, [
      workspaceA,
      workspaceB,
    ]);
    await admin.query(
      `INSERT INTO "${schema}".tenant_settings (tenant_id, proxy_mode) VALUES ($1, true)`,
      [workspaceA],
    );
    const memberships = app.get(MembershipService);
    const bothId = await newUser('both');
    const onlyAId = await newUser('only-a');
    const memberOfB = await newUser(MARKER);
    for (const [authUserId, tenantId] of [
      [bothId, workspaceA],
      [bothId, workspaceB],
      [onlyAId, workspaceA],
      [memberOfB, workspaceB],
    ])
      await memberships.create({ authUserId, tenantId, role: 'admin' });
    b = await seedWorkspaceResources(
      admin,
      schema,
      workspaceB,
      bothId,
      memberOfB,
    );
    keyA = await apiKey(workspaceA);
    keyB = await apiKey(workspaceB);
    both = { id: bothId, call: await signIn(workspaceA, bothId) };
    onlyA = { id: onlyAId, call: await signIn(workspaceA, onlyAId) };

    mcpToken = await connectAssistant(bothId, workspaceA);
    before = await snapshotWorkspace(admin, schema, workspaceB);
  }, 120_000);

  afterAll(async () => {
    // Closing either application closes the connection they share: only at the end.
    await worker?.close().catch(() => undefined);
    await app?.close().catch(() => undefined);
    if (db?.isInitialized) await db.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.destroy();
    }
    process.env = previousEnv;
  }, 60_000);

  const pathOf = (key: string, route: TenantRoute, ids: WorkspaceResources) => {
    const [method, template] = key.split(' ');
    const values = route.params(ids);
    let next = 0;
    const path = template.replace(/:[A-Za-z]+/g, () =>
      encodeURIComponent(String(values[next++])),
    );
    return { method, path: route.query ? `${path}?${route.query}` : path };
  };

  const send = (
    caller: Caller,
    key: string,
    route: TenantRoute,
    ids: WorkspaceResources = b,
  ) => {
    const { method, path } = pathOf(key, route, ids);
    const pending = caller(method, path).set(
      'Idempotency-Key',
      randomUUID().replaceAll('-', ''),
    );
    if (route.upload)
      return pending
        .field('password', 'x')
        .attach('file', Buffer.from('not a certificate'), 'a.pfx');
    return route.body ? pending.send(route.body(ids)) : pending;
  };

  /** Asks every route and reports the ones that did not refuse, all at once. */
  async function sweep(caller: Caller) {
    const failures: string[] = [];
    const cases: Array<[string, TenantRoute, WorkspaceResources]> = [
      ...Object.entries(TENANT_ROUTES).map(
        ([key, route]) =>
          [key, route, b] as [string, TenantRoute, WorkspaceResources],
      ),
      ...DOCUMENT_ROUTES.flatMap((key) =>
        [b.nfe, b.nfce].map(
          (id) =>
            [key, TENANT_ROUTES[key], { ...b, nfse: id, nfe: id }] as [
              string,
              TenantRoute,
              WorkspaceResources,
            ],
        ),
      ),
    ];
    for (const [key, route, ids] of cases) {
      const response = await send(caller, key, route, ids);
      if (![403, 404].includes(response.status))
        failures.push(
          `${key} -> ${response.status} ${JSON.stringify(response.body).slice(0, 160)}`,
        );
      else if (JSON.stringify(response.body).includes(`${MARKER} `))
        failures.push(`${key} leaked data`);
    }
    expect(failures).toEqual([]);
    expect(await snapshotWorkspace(admin, schema, workspaceB)).toEqual(before);
  }

  it('classifies every route that receives an id', () => {
    const routes = routesWithParameters(app).filter(
      (route) => !route.split(' ')[1].startsWith('platform/'),
    );
    const classified = [
      ...Object.keys(TENANT_ROUTES),
      ...Object.keys(OTHER_ROUTES),
    ];
    // A new route with an id goes in TENANT_ROUTES (and is then asked with another workspace's id).
    expect(routes.filter((route) => !classified.includes(route))).toEqual([]);
    expect(classified.filter((route) => !routes.includes(route))).toEqual([]);
  });

  it('serves the same routes to the workspace that owns the ids', async () => {
    const failures: string[] = [];
    for (const [key, route] of Object.entries(TENANT_ROUTES)) {
      if (!route.ownerReads) continue;
      const response = await send(keyB, key, route);
      if (response.status !== 200)
        failures.push(
          `${key} -> ${response.status} ${JSON.stringify(response.body).slice(0, 160)}`,
        );
    }
    expect(failures).toEqual([]);
    before = await snapshotWorkspace(admin, schema, workspaceB);
  }, 60_000);

  it('refuses the ids of B to an admin of both, signed in to A', async () => {
    await sweep(both.call);
  }, 120_000);

  it('refuses the ids of B to an admin of A only', async () => {
    onlyA = { ...onlyA, call: await signIn(workspaceA, onlyA.id) };
    await sweep(onlyA.call);
    const switched = await onlyA
      .call('POST', 'auth/session/tenant')
      .send({ tenantId: workspaceB });
    expect(switched.status).toBe(403);
  }, 120_000);

  it('refuses the ids of B to an API key of A', async () => {
    await sweep(keyA);
  }, 120_000);

  it('lists nothing of B in A', async () => {
    both = { ...both, call: await signIn(workspaceA, both.id) };
    const lists = [
      'companies',
      'certificates',
      'invoices',
      'invoices/overview',
      'customers',
      'credits',
      'credits/history',
      'auth/api-keys',
      'auth/members',
      'auth/memberships',
      'auth/invitations',
      'audit-events',
      'webhooks',
      'webhooks/deliveries',
      'webhooks/deliveries/stats',
      'integrations/connections',
      'integrations/operations?environment=test',
      'schedules',
      'imports',
      'billing/payments',
      'billing/usage',
      'billing/plan',
      'settings',
      'mcp/connections',
      'invoices/inutilizations',
    ];
    for (const caller of [both.call, keyA])
      for (const path of lists) {
        const response = await caller('GET', path);
        const body = JSON.stringify(response.body);
        expect([path, body.includes(`${MARKER} `)]).toEqual([path, false]);
        for (const id of [b.company, b.nfse, b.nfe, b.webhook, b.connection])
          expect([path, body.includes(id)]).toEqual([path, false]);
      }
  }, 60_000);

  it('refuses an id of B sent in the body or the query', async () => {
    both = { ...both, call: await signIn(workspaceA, both.id) };
    const invoice = {
      companyId: b.company,
      customer: { name: 'Cliente', taxId: '52998224725' },
      service: { description: 'Serviço', code: '010601' },
      amount: 10,
      competenceDate: '2026-09-01',
    };
    for (const caller of [both.call, keyA]) {
      for (const [path, body] of [
        ['invoices', invoice],
        ['invoices/calculate', invoice],
      ] as Array<[string, object]>) {
        const response = await caller('POST', path)
          .set('Idempotency-Key', randomUUID())
          .send(body);
        expect([path, response.status]).toEqual([path, 404]);
      }
      for (const path of [
        `invoices?companyId=${b.company}`,
        `webhooks/deliveries?webhookConfigId=${b.webhook}`,
      ]) {
        const response = await caller('GET', path);
        expect(JSON.stringify(response.body)).not.toContain(`${MARKER} `);
        expect(JSON.stringify(response.body)).not.toContain(b.nfse);
        expect(JSON.stringify(response.body)).not.toContain(b.delivery);
      }
    }
    expect(await snapshotWorkspace(admin, schema, workspaceB)).toEqual(before);
  }, 60_000);

  it('hides the platform routes from workspace admins and keys', async () => {
    for (const route of routesWithParameters(app)) {
      const [method, template] = route.split(' ');
      if (!template.startsWith('platform/')) continue;
      const path = template.replace(/:[A-Za-z]+/g, workspaceB);
      for (const caller of [both.call, keyA])
        expect([route, (await caller(method, path).send({})).status]).toEqual([
          route,
          404,
        ]);
    }
  }, 60_000);

  it('keeps an MCP connection of A inside A', async () => {
    expect(mcpToken).toBeDefined();
    const rpc = (method: string, params?: object) =>
      request(server())
        .post('/v1/mcp')
        .set('Authorization', `Bearer ${mcpToken}`)
        .send({ jsonrpc: '2.0', id: 1, method, params });
    const listed = await rpc('tools/list');
    const tools = listed.body.result.tools as Array<{
      name: string;
      inputSchema: { properties?: Record<string, unknown> };
    }>;
    const values: Record<string, unknown> = {
      id: b.nfse,
      invoice_id: b.nfse,
      document_id: b.nfe,
      company_id: b.company,
      certificate_id: b.certificate,
      webhook_id: b.webhook,
      delivery_id: b.delivery,
      schedule_id: b.schedule,
      import_id: b.import,
      favorite_id: b.favorite,
      profile_id: b.serviceProfile,
      service_profile_id: b.serviceProfile,
      payment_id: b.payment,
      marketplace_id: b.marketplace,
      external_id: b.externalId,
      line: 2,
      confirm: true,
      reason: 'Teste de isolamento entre workspaces',
      amount: 1,
      name: 'Outro',
      description: 'Outra',
      month: '2026-09',
      year: 2026,
    };
    const failures: string[] = [];
    let asked = 0;
    for (const tool of tools) {
      const properties = Object.keys(tool.inputSchema.properties ?? {});
      const args = Object.fromEntries(
        properties.filter((p) => p in values).map((p) => [p, values[p]]),
      );
      if (tool.name.startsWith('schedule_')) args.id = b.schedule;
      if (tool.name.startsWith('import_')) args.id = b.import;
      if (tool.name.startsWith('webhook_')) args.id = b.delivery;
      if (tool.name === 'payment_status') args.id = b.payment;
      if (tool.name === 'customer_update' || tool.name === 'customer_delete')
        args.tax_id = b.customerTaxId;
      const response = await rpc('tools/call', {
        name: tool.name,
        arguments: args,
      });
      asked += 1;
      const text = JSON.stringify(response.body);
      if (text.includes(`${MARKER} `) || text.includes(`${MARKER}.example`))
        failures.push(`${tool.name}: ${text.slice(0, 200)}`);
    }
    expect(asked).toBeGreaterThan(40);
    expect(failures).toEqual([]);
    expect(await snapshotWorkspace(admin, schema, workspaceB)).toEqual(before);
  }, 120_000);

  describe('a viewer, and changing roles', () => {
    const workspaceC = randomUUID();
    let owner: { id: string; call: Caller };
    let second: { id: string; call: Caller };
    let third: { id: string; call: Caller };
    let viewer: { id: string; call: Caller };

    /** Changes that are about the person, not about the workspace: open to every role. */
    const OPEN_TO_EVERY_ROLE = [
      'POST auth/logout',
      'PATCH auth/profile',
      'PATCH email-preferences',
      'POST auth/invitations/preview',
      'POST auth/invitations/accept',
      'POST auth/session/logout',
      'POST auth/session/tenant',
      'POST workspaces',
      'PUT roadmap/items/:id/like',
      'DELETE roadmap/items/:id/like',
      'POST roadmap/suggestions',
      // Deleting one's own account; deleting the workspace asks for its owner.
      'POST account-deletion/code',
      'POST account-deletion/account',
      'DELETE account-deletion/account',
      // Referrals are the person's own, not the workspace's.
      'POST referrals/link',
      'POST referrals/pix-key-code',
      'POST referrals/payouts',
      // The MCP protocol: the role is checked for each tool.
      'POST mcp',
      'DELETE mcp/connections/:id',
      'POST mcp/consent',
      // The limit of another workspace, only for the owner of its payer: not a role here.
      'PATCH workspaces/:id',
      // Any member of a shared workspace may ask its payer for more notes.
      'POST workspaces/current/limit-request',
      // A link to a document the viewer may already download.
      'POST invoices/:id/download-url',
      'POST security/otp/challenges',
      'POST security/otp/challenges/:challengeId/verify',
    ];

    const person = async (role: 'admin' | 'developer' | 'viewer') => {
      const id = await newUser(`c-${role}`);
      await app
        .get(MembershipService)
        .create({ authUserId: id, tenantId: workspaceC, role });
      return { id, call: await signIn(workspaceC, id) };
    };

    beforeAll(async () => {
      await admin.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
        workspaceC,
      ]);
      owner = await person('admin');
      second = await person('admin');
      third = await person('developer');
      viewer = await person('viewer');
      await admin.query(
        `UPDATE "${schema}".tenants SET owner_user_id = $1 WHERE id = $2`,
        [owner.id, workspaceC],
      );
    });

    it('refuses every change to a viewer', async () => {
      const allowed: string[] = [];
      const routes = allRoutes(app).filter(
        (route) =>
          !route.startsWith('GET ') &&
          !OPEN_TO_EVERY_ROLE.includes(route) &&
          !PUBLIC_ROUTES.some((prefix) =>
            route.split(' ')[1].startsWith(prefix),
          ),
      );
      expect(routes.length).toBeGreaterThan(60);
      for (const route of routes) {
        const [method, template] = route.split(' ');
        const path = template.replace(/:[A-Za-z]+/g, randomUUID());
        const response = await viewer.call(method, path).send({});
        // 404: the platform routes do not exist for a workspace member.
        if (![403, 404].includes(response.status))
          allowed.push(`${route} -> ${response.status}`);
      }
      expect(allowed).toEqual([]);
    }, 60_000);

    it('lets the assistant of a viewer change nothing', async () => {
      const token = await connectAssistant(viewer.id, workspaceC);
      const rpc = (method: string, params?: object) =>
        request(server())
          .post('/v1/mcp')
          .set('Authorization', `Bearer ${token}`)
          .send({ jsonrpc: '2.0', id: 1, method, params });
      const before = await snapshotWorkspace(admin, schema, workspaceC);
      const listed = await rpc('tools/list');
      const tools = listed.body.result.tools as Array<{
        name: string;
        annotations?: { readOnlyHint?: boolean };
      }>;
      const writing = tools.filter(
        (tool) => tool.annotations?.readOnlyHint === false,
      );
      expect(writing.length).toBeGreaterThan(20);
      for (const tool of writing) {
        const response = await rpc('tools/call', {
          name: tool.name,
          arguments: { confirm: true },
        });
        expect([
          tool.name,
          Boolean(response.body.error || response.body.result?.isError),
        ]).toEqual([tool.name, true]);
      }
      expect(await snapshotWorkspace(admin, schema, workspaceC)).toEqual(
        before,
      );
    }, 120_000);

    it('lets a viewer read, but not keys, team or certificates', async () => {
      for (const path of ['companies', 'invoices', 'credits', 'billing/plan'])
        expect([path, (await viewer.call('GET', path)).status]).toEqual([
          path,
          200,
        ]);
      for (const path of [
        'auth/api-keys',
        'auth/members',
        'certificates',
        'webhooks',
        'audit-events',
      ])
        expect([path, (await viewer.call('GET', path)).status]).toEqual([
          path,
          403,
        ]);
    });

    it('shows each person only their own referrals, in any workspace', async () => {
      for (const [id, code, mask] of [
        [owner.id, 'ownercode234', 'do•••@example.com'],
        [viewer.id, 'viewercode23', 'le•••@example.com'],
      ])
        await admin.query(
          `INSERT INTO "${schema}".referral_participants
             (auth_user_id, code, terms_version, terms_accepted_at, pix_key_enc, pix_key_mask)
           VALUES ($1, $2, 'old', now(), 'x', $3)`,
          [id, code, mask],
        );
      for (const [who, mask] of [
        [viewer, 'le•••@example.com'],
        [owner, 'do•••@example.com'],
        [second, null],
      ] as const) {
        const seen = await who.call('GET', 'referrals/me');
        expect([seen.status, seen.body.data.pixKeyMask]).toEqual([200, mask]);
      }
    });

    it('shows a viewer the balance, but no payments or billing details', async () => {
      for (const path of [
        'billing/payments',
        `billing/payments/${randomUUID()}/status`,
        'billing/checkout/cs_test_x',
      ])
        expect([path, (await viewer.call('GET', path)).status]).toEqual([
          path,
          403,
        ]);
      await admin.query(
        `INSERT INTO "${schema}".tenant_billing (tenant_id, stripe_status, paid_until) VALUES ($1, 'active', now() + interval '10 days') ON CONFLICT (tenant_id) DO UPDATE SET stripe_status = 'active', paid_until = now() + interval '10 days'`,
        [workspaceC],
      );
      await admin.query(
        `UPDATE "${schema}".tenants SET plan_id = (SELECT id FROM "${schema}".plans WHERE slug = 'free') WHERE id = $1`,
        [workspaceC],
      );
      const seen = await viewer.call('GET', 'billing/plan');
      expect(seen.body.data.subscription.paid_until).toBeNull();
      const full = await owner.call('GET', 'billing/plan');
      expect(full.body.data.subscription.paid_until).not.toBeNull();
    });

    it('lets a viewer connect an assistant with the read scope only', async () => {
      const oauth = {
        client_id: 'corvo-mcp',
        redirect_uri: 'http://localhost:9999/callback',
        state: 'xyz',
        code_challenge: createHash('sha256')
          .update('v'.repeat(43))
          .digest('base64url'),
        code_challenge_method: 'S256',
      };
      const context = await viewer.call(
        'GET',
        `mcp/consent?${new URLSearchParams(oauth).toString()}`,
      );
      expect(context.status).toBe(200);
      const [workspace] = context.body.data.tenants as Array<{
        read_only: boolean;
        allowed_scopes: string[];
      }>;
      expect(workspace).toMatchObject({
        read_only: true,
        allowed_scopes: ['nfse:read'],
      });
      const approve = (scope: string) =>
        viewer.call('POST', 'mcp/consent').send({
          ...oauth,
          scope,
          decision: 'allow',
          tenant_id: workspaceC,
        });
      expect((await approve('nfse:read nfse:write')).status).toBe(403);
      expect((await approve('nfse:read')).status).toBe(200);
    });

    const change = (by: { call: Caller }, id: string, role: string) =>
      by.call('PATCH', `auth/members/${id}`).send({ role });

    it('changes a role from the next request on, for the session and the keys', async () => {
      second = { ...second, call: await signIn(workspaceC, second.id) };
      const { plaintext } = await apiKeys.create(
        {
          activeTenantId: workspaceC,
          authUserId: third.id,
          principalType: 'tenant_member',
          role: 'developer',
          permissions: permissionsForTenantRole('developer'),
        } as unknown as AuthContext,
        { name: 'ci', environment: 'test', scope: 'invoices_read_write' },
      );
      const withKey = () =>
        request(server()).get('/v1/companies').set('x-api-key', plaintext);
      expect((await withKey()).status).toBe(200);
      third = { ...third, call: await signIn(workspaceC, third.id) };
      expect((await third.call('GET', 'auth/api-keys')).status).toBe(200);

      const assistant = await connectAssistant(third.id, workspaceC);
      const listTools = () =>
        request(server())
          .post('/v1/mcp')
          .set('Authorization', `Bearer ${assistant}`)
          .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect((await listTools()).status).toBe(200);

      expect((await change(owner, third.id, 'viewer')).status).toBe(200);
      expect((await listTools()).status).toBe(401);

      expect((await third.call('GET', 'auth/api-keys')).status).toBe(403);
      // A read-only member keeps no key at all.
      expect((await withKey()).status).toBe(401);
      const [event] = await admin.query(
        `SELECT metadata FROM "${schema}".account_audit_events WHERE tenant_id = $1 AND action = 'member.role_changed'`,
        [workspaceC],
      );
      expect(event.metadata).toEqual({ from: 'developer', to: 'viewer' });
    });

    it('protects the owner and oneself, and only an admin changes roles', async () => {
      second = { ...second, call: await signIn(workspaceC, second.id) };
      owner = { ...owner, call: await signIn(workspaceC, owner.id) };
      const ofOwner = await change(second, owner.id, 'viewer');
      expect([ofOwner.status, ofOwner.body.code]).toEqual([
        409,
        'ERROR_WORKSPACE_OWNER_PROTECTED',
      ]);
      const own = await change(second, second.id, 'viewer');
      expect([own.status, own.body.code]).toEqual([
        403,
        'ERROR_CANNOT_CHANGE_OWN_ROLE',
      ]);
      viewer = { ...viewer, call: await signIn(workspaceC, viewer.id) };
      expect((await change(viewer, third.id, 'admin')).status).toBe(403);
      const removal = await second.call('DELETE', `auth/members/${owner.id}`);
      expect(removal.status).toBe(409);
    });

    it('keeps an admin when two admins demote each other at once', async () => {
      // Without an owner, only the last-admin rule stands.
      await admin.query(
        `UPDATE "${schema}".tenants SET owner_user_id = NULL WHERE id = $1`,
        [workspaceC],
      );
      owner = { ...owner, call: await signIn(workspaceC, owner.id) };
      second = { ...second, call: await signIn(workspaceC, second.id) };
      const statuses = await Promise.all([
        change(owner, second.id, 'viewer').then((r) => r.status),
        change(second, owner.id, 'viewer').then((r) => r.status),
      ]);
      expect(statuses.sort()).toEqual([200, 403]);
      const [{ admins }] = await admin.query(
        `SELECT count(*)::int AS admins FROM "${schema}".tenant_memberships WHERE tenant_id = $1 AND role = 'admin' AND is_active`,
        [workspaceC],
      );
      expect(admins).toBe(1);
    });
  });

  it('keeps the worker jobs of A away from B', async () => {
    const { WorkerAppModule } = require('@/worker-app.module');
    const module = await Test.createTestingModule({
      imports: [WorkerAppModule],
    })
      .overrideProvider(DataSource)
      .useValue(db)
      .compile();
    const application = module.createNestApplication({ logger: false });
    await application.init();
    worker = application;
    const get = (path: string, name: string) =>
      application.get<any, any>(require(path)[name], { strict: false });
    const workflow = get(
      '@/modules/invoice/application/nfse-workflow.service',
      'NfseWorkflowService',
    );
    const cancellation = get(
      '@/modules/invoice/application/nfse-cancellation.service',
      'NfseCancellationService',
    );
    const docPrep = get(
      '@/modules/invoice/jobs/nfse-doc-prep.processor',
      'NfseDocPrepProcessor',
    );
    const email = get(
      '@/modules/invoice/jobs/nfse-email.processor',
      'NfseEmailProcessor',
    );
    const reader = get(
      '@/modules/import/application/import-reader.service',
      'ImportReaderService',
    );
    const emitter = get(
      '@/modules/import/application/import-emit.service',
      'ImportEmitService',
    );
    // A job that names workspace A and something of B.
    const invoiceJob = { invoiceId: b.nfse, tenantId: workspaceA };
    const importJob = {
      importId: b.import,
      tenantId: workspaceA,
      environment: 'test',
    };
    const queued = (data: object) => ({
      data,
      name: 'job',
      id: randomUUID(),
      attemptsMade: 0,
      opts: {},
    });
    const jobs: Array<() => Promise<unknown>> = [
      () => workflow.process(invoiceJob),
      () => workflow.process({ ...invoiceJob, review: 'discard' }),
      () => workflow.process({ ...invoiceJob, review: 'sweep' }),
      () => workflow.process({ ...invoiceJob, review: 'renumber' }),
      () => cancellation.process(invoiceJob),
      () => docPrep.process(queued({ ...invoiceJob, companyId: b.company })),
      () => email.process(queued(invoiceJob)),
      () => reader.read(importJob),
      () => emitter.run(importJob),
      () => emitter.failRun(importJob),
    ];
    // Refusing loudly is as good as doing nothing: what counts is that B stays as it was.
    for (const job of jobs) await job().catch(() => undefined);
    expect(await snapshotWorkspace(admin, schema, workspaceB)).toEqual(before);
  }, 120_000);

  describe('row level security alone, queries without a tenant filter', () => {
    let tables: string[];
    beforeAll(async () => {
      installRlsConnectionScope(db);
      const rows: Array<{ relname: string }> = await admin.query(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relrowsecurity ORDER BY 1`,
        [schema],
      );
      tables = rows.map((r) => r.relname);
    });

    const scoped = <T>(userId: string, work: () => Promise<T>) =>
      runWithAuthUser(userId, () => runWithTenant(workspaceA, work));

    it('covers every table the runtime requires to be protected', () => {
      expect(
        TENANT_RLS_TABLES.filter((name) => !tables.includes(name)),
      ).toEqual([]);
    });

    it('shows no row of B', async () => {
      const [{ total }]: Array<{ total: number }> = await admin.query(
        `SELECT count(*)::int AS total FROM "${schema}".nfse_invoices WHERE tenant_id = $1`,
        [workspaceB],
      );
      expect(total).toBeGreaterThan(0);
      const ids = Object.values(b).filter(
        (value) => value.length === 36 && value !== b.member,
      );
      for (const table of tables) {
        const rows: Array<Record<string, unknown>> = await runWithTenant(
          workspaceA,
          () => db.query(`SELECT * FROM "${schema}"."${table}"`),
        );
        const leaked = rows.filter(
          (row) =>
            row.tenant_id === workspaceB ||
            row.id === workspaceB ||
            ids.some((id) => Object.values(row).includes(id)),
        );
        expect([table, leaked.length]).toEqual([table, 0]);
      }
    });

    it('shows only the workspace in scope to someone who belongs to both', async () => {
      const rows: Array<{ id: string }> = await scoped(both.id, () =>
        db.query(`SELECT id FROM "${schema}".tenants`),
      );
      expect(rows.map((r) => r.id)).toEqual([workspaceA]);
    });

    it('knows that a government note is taken, without reading whose it is', async () => {
      const invoices = app.get<IInvoiceRepository>(INVOICE_REPOSITORY);
      await runWithTenant(workspaceA, async () => {
        await expect(
          invoices.isAccessKeyHeldByAnother(b.nfseXKey, randomUUID()),
        ).resolves.toBe(true);
        await expect(
          invoices.isAccessKeyHeldByAnother(b.nfseXKey, b.nfse),
        ).resolves.toBe(false);
      });
    });

    it('changes and deletes nothing of B', async () => {
      for (const table of tables.filter((t) => t !== 'tenant_memberships')) {
        const [column]: Array<{ column_name: string }> = await admin.query(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position LIMIT 1`,
          [schema, table],
        );
        await runWithTenant(workspaceA, () =>
          db.query(
            `UPDATE "${schema}"."${table}" SET "${column.column_name}" = "${column.column_name}"`,
          ),
        ).catch(() => undefined);
      }
      await runWithTenant(workspaceA, () =>
        db.query(`DELETE FROM "${schema}".webhook_deliveries`),
      );
      await runWithTenant(workspaceA, () =>
        db.query(`DELETE FROM "${schema}".customers`),
      );
      expect(await snapshotWorkspace(admin, schema, workspaceB)).toEqual(
        before,
      );
    });
  });

  describe('a session whose workspace stopped being available', () => {
    /** A person with their own workspace (or none) and a session in one they were removed from. */
    async function removedFrom(withOwn: boolean) {
      const userId = await newUser('removed');
      const left = randomUUID();
      const memberships = app.get(MembershipService);
      await admin.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
        left,
      ]);
      if (withOwn) {
        await admin.query(`INSERT INTO "${schema}".tenants (id) VALUES ($1)`, [
          userId,
        ]);
        await memberships.create({
          authUserId: userId,
          tenantId: userId,
          role: 'admin',
        });
      }
      const membership = await memberships.create({
        authUserId: userId,
        tenantId: left,
        role: 'developer',
      });
      const call = await signIn(left, userId);
      expect((await call('GET', 'companies')).status).toBe(200);
      await runWithTenant(left, () =>
        memberships.update({ ...membership, isActive: false }, left),
      );
      return { userId, left, call };
    }

    it('refuses the request, then works in the person’s own workspace', async () => {
      const { userId, left, call } = await removedFrom(true);
      const refused = await call('POST', 'companies').send({});
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('ERROR_WORKSPACE_CHANGED');
      const session = await call('GET', 'auth/session');
      expect(session.body.data.activeTenantId).toBe(userId);
      expect((await call('GET', 'companies')).status).toBe(200);
      const back = await call('POST', 'auth/session/tenant').send({
        tenantId: left,
      });
      expect(back.status).toBe(403);
    });

    it('answers the session with the own workspace straight away', async () => {
      const { userId, call } = await removedFrom(true);
      const session = await call('GET', 'auth/session');
      expect(session.status).toBe(200);
      expect(session.body.data.activeTenantId).toBe(userId);
    });

    it('with no workspace left counts as signed out, and can still sign out', async () => {
      const { call } = await removedFrom(false);
      expect((await call('GET', 'auth/session')).status).toBe(401);
      expect((await call('GET', 'companies')).status).toBe(401);
      expect((await call('POST', 'auth/session/logout')).status).toBe(204);
    });

    it('signs out even before anything moved the session', async () => {
      const { call } = await removedFrom(true);
      expect((await call('POST', 'auth/session/logout')).status).toBe(204);
      expect((await call('GET', 'auth/session')).status).toBe(401);
    });

    it('still asks for the CSRF token to sign out', async () => {
      const { call } = await removedFrom(true);
      const forged = await call('POST', 'auth/session/logout').set(
        'x-csrf-token',
        'forged',
      );
      expect(forged.status).toBe(403);
    });
  });
});
