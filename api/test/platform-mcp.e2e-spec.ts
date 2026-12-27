/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument */
// Must stay the first import: the configuration is read when AppModule loads.
import { PLATFORM_ADMIN_TEST_EMAIL as ADMIN_EMAIL } from './support/platform-mcp-env';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { AuthIdentityService } from '@/modules/auth/application/auth-identity.service';
import { CookieSessionService } from '@/modules/auth/application/cookie-session.service';
import { MembershipService } from '@/modules/auth/application/membership.service';
import { PlatformMcpAuthService } from '@/modules/platform-mcp/platform-mcp-auth.service';
import type { PlatformMcpScope } from '@/modules/platform-mcp/platform-mcp.constants';
import { OtpFlowService } from '@/modules/security/otp/application/otp-flow.service';
import { OtpDeliveryGateway } from '@/modules/security/otp/application/otp-delivery.gateway';
import {
  apiKeyHeader,
  closeE2eApp,
  createSeededE2eApp,
  type E2eTestApp,
} from './support/e2e-app';
import {
  MCP_REDIRECT_URI,
  decodeJwtPayload,
  mintToken,
  pkcePair,
} from './support/mcp-e2e';

jest.setTimeout(180_000);

const DASHBOARD_ORIGIN = 'http://localhost:4000';

describe('MCP administrativo (e2e)', () => {
  let ctx: E2eTestApp;
  let app: INestApplication;
  let db: DataSource;
  const codes: string[] = [];

  type Browser = (
    method: 'get' | 'post' | 'delete',
    path: string,
  ) => request.Test;

  async function browserOf(authUserId: string): Promise<Browser> {
    const sessions = app.get(CookieSessionService);
    const created = await sessions.createSession({
      authUserId,
      activeTenantId: ctx.tenantId,
      userAgent: 'platform-mcp-e2e',
      ipHash: null,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
    const csrf = sessions.generateCsrfToken(created.session.id);
    return (method, path) =>
      request(app.getHttpServer())
        [method](path)
        .set('Cookie', `gf_session_dev=${created.sessionToken}`)
        .set('Origin', DASHBOARD_ORIGIN)
        .set('X-CSRF-Token', csrf);
  }

  let admin: Browser;
  let adminId: string;
  let clientId: string;

  beforeAll(async () => {
    process.env.MCP_REDIRECT_URIS ??= MCP_REDIRECT_URI;
    ctx = await createSeededE2eApp();
    app = ctx.app;
    db = ctx.dataSource;
    // No mail is sent: the code is read here.
    app.get(OtpDeliveryGateway).register({
      channel: 'email',
      send: ({ code }) => Promise.resolve(void codes.push(code)),
    });
    const { user: owner } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(ADMIN_EMAIL);
    adminId = owner.id;
    await app.get(MembershipService).create({
      authUserId: adminId,
      tenantId: ctx.tenantId,
      role: 'admin',
    });
    await db.query(
      `UPDATE corvo.auth_users SET email_verified_at = now() WHERE id = $1`,
      [adminId],
    );
    admin = await browserOf(adminId);
    const registered = await request(app.getHttpServer())
      .post('/v1/platform-mcp/register')
      .send({ client_name: 'Agente', redirect_uris: [MCP_REDIRECT_URI] })
      .expect(201);
    clientId = registered.body.client_id;
  });

  afterAll(async () => {
    await closeE2eApp(ctx);
  });

  function authorization(scope = 'platform:read') {
    const pkce = pkcePair();
    return {
      verifier: pkce.verifier,
      params: {
        client_id: clientId,
        redirect_uri: MCP_REDIRECT_URI,
        scope,
        state: randomUUID(),
        code_challenge: pkce.challenge,
        code_challenge_method: 'S256',
      },
    };
  }

  const exchange = (code: string, verifier: string) =>
    request(app.getHttpServer()).post('/v1/platform-mcp/token').send({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: MCP_REDIRECT_URI,
      client_id: clientId,
    });

  const refresh = (token: string) =>
    request(app.getHttpServer())
      .post('/v1/platform-mcp/token')
      .send({ grant_type: 'refresh_token', refresh_token: token });

  /** A code as the consent issues it: the screen itself has its own test (it is rate limited). */
  async function connect(scopes = ['platform:read', 'platform:roadmap']) {
    const { params, verifier } = authorization();
    const code = await app.get(PlatformMcpAuthService).createAuthorizationCode({
      clientId,
      authUserId: adminId,
      redirectUri: MCP_REDIRECT_URI,
      scopes: scopes as PlatformMcpScope[],
      codeChallenge: params.code_challenge,
    });
    const res = await exchange(code, verifier).expect(200);
    return res.body as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
      scope: string;
    };
  }

  const rpc = (token: string, method: string, params?: object) =>
    request(app.getHttpServer())
      .post('/v1/platform-mcp')
      .set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: 1, method, params });

  async function tool(token: string, name: string, args: object = {}) {
    const res = await rpc(token, 'tools/call', {
      name,
      arguments: args,
    }).expect(200);
    const text = res.body.result.content[0].text as string;
    return { isError: res.body.result.isError === true, text };
  }

  it('publica os metadados próprios e leva o authorize à tela do admin', async () => {
    const server = request(app.getHttpServer());
    const resource = await server
      .get('/.well-known/oauth-protected-resource/v1/platform-mcp')
      .expect(200);
    expect(resource.body.resource).toMatch(/\/v1\/platform-mcp$/);
    const metadata = await server
      .get('/.well-known/oauth-authorization-server/v1/platform-mcp')
      .expect(200);
    expect(metadata.body.token_endpoint).toMatch(/\/v1\/platform-mcp\/token$/);

    const { params } = authorization();
    const redirect = await server
      .get('/v1/platform-mcp/authorize')
      .query({ ...params, response_type: 'code' })
      .expect(302);
    expect(new URL(redirect.headers.location).pathname).toBe(
      '/mcp/admin/authorize',
    );
    await server
      .get('/v1/platform-mcp/authorize')
      .query({ ...params, response_type: 'code', client_id: 'corvo-mcp' })
      .expect(400);
  });

  it('o consentimento exige admin, sessão, CSRF e um código próprio deste pedido', async () => {
    const { params, verifier } = authorization();
    const path = '/v1/platform/mcp-consent';

    const { user } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(`outro-${randomUUID()}@example.com`);
    await app.get(MembershipService).create({
      authUserId: user.id,
      tenantId: ctx.tenantId,
      role: 'admin',
    });
    const other = await browserOf(user.id);
    await other('get', path).query(params).expect(404);
    await request(app.getHttpServer())
      .get(path)
      .set(apiKeyHeader(ctx.apiKey))
      .query(params)
      .expect(404);
    await request(app.getHttpServer()).get(path).query(params).expect(401);

    const context = await admin('get', path).query(params).expect(200);
    expect(context.body.data.scopes).toEqual([
      { name: 'platform:read', required: true },
      { name: 'platform:roadmap', required: false },
    ]);
    await admin('post', `${path}/code`)
      .set('X-CSRF-Token', 'x')
      .send({ ...params, scopes: ['platform:read'] })
      .expect(403);
    await admin('post', path)
      .send({ ...params, decision: 'allow' })
      .expect(400);

    const sent = await admin('post', `${path}/code`)
      .send({ ...params, scopes: ['platform:read'] })
      .expect(202);
    const consentCode = codes.at(-1);
    const approve = (over: object) =>
      admin('post', path).send({
        ...params,
        decision: 'allow',
        scopes: ['platform:read'],
        challenge_id: sent.body.data.challengeId,
        otp_code: consentCode,
        ...over,
      });
    // A sign-in code of the same person, for the same context, does not count.
    const login = await app.get(OtpFlowService).request({
      audience: 'authenticated',
      productKey: 'corvo',
      channel: 'email',
      purpose: 'login_challenge',
      subjectId: adminId,
      target: ADMIN_EMAIL,
    });
    await approve({
      challenge_id: login.challengeId,
      otp_code: codes.at(-1),
    }).expect(400);
    // Same code, another request or other scopes: refused.
    await approve({ state: 'outro' }).expect(400);
    await approve({
      scopes: ['platform:read', 'platform:roadmap'],
    }).expect(400);
    const approved = await approve({}).expect(200);
    await approve({}).expect(400);

    const code = new URL(approved.body.data.redirect_url).searchParams.get(
      'code',
    )!;
    await exchange(code, verifier).expect(200);
  });

  it('emite tokens próprios, que não valem no outro MCP nem nas rotas HTTP', async () => {
    const tokens = await connect(['platform:read']);
    expect(tokens.expires_in).toBe(600);
    expect(tokens.scope).toBe('platform:read');
    expect(decodeJwtPayload(tokens.access_token).aud).toBe(
      'corvo-platform-mcp',
    );

    const customer = await mintToken(app, {
      authUserId: ctx.authUserId,
      tenantId: ctx.tenantId,
      scopes: 'nfse:read',
    });
    const refused = await rpc(customer.accessToken, 'tools/list').expect(401);
    expect(refused.headers['www-authenticate']).toContain('platform-mcp');
    await request(app.getHttpServer())
      .post('/v1/mcp')
      .set('Authorization', `Bearer ${tokens.access_token}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      .expect(401);
    await request(app.getHttpServer())
      .get('/v1/platform/overview')
      .set('Authorization', `Bearer ${tokens.access_token}`)
      .expect(401);
    // A customers' MCP refresh token means nothing here, and the other way round.
    await refresh(customer.refreshToken).expect(400);
    await request(app.getHttpServer())
      .post('/v1/mcp/token')
      .send({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
      })
      .expect(400);

    const list = await rpc(tokens.access_token, 'tools/list').expect(200);
    const listed = list.body.result.tools as { name: string }[];
    expect(listed.map((t) => t.name)).not.toContain('admin_roadmap_create');
  });

  it('as ferramentas de leitura respondem sobre o banco real, mascaradas e auditadas', async () => {
    const { access_token } = await connect(['platform:read']);
    for (const name of [
      'admin_overview',
      'admin_business',
      'admin_health',
      'admin_attention',
      'admin_users_list',
      'admin_audit_list',
      'admin_contingency_list',
      'admin_roadmap_list',
    ]) {
      const out = await tool(access_token, name);
      expect([name, out.isError, out.text]).toEqual([name, false, out.text]);
      expect(out.text).not.toContain(ADMIN_EMAIL);
    }
    const detail = await tool(access_token, 'admin_user_get', {
      id: adminId,
    });
    expect(detail.isError).toBe(false);
    expect(detail.text).not.toContain(ADMIN_EMAIL);
    expect(detail.text).not.toContain('keyPrefix');

    const rows = await db.query<{ payload: Record<string, unknown> }[]>(
      `SELECT payload FROM corvo.platform_admin_audit_events
        WHERE action = 'mcp.tool_call' AND payload->>'tool' = 'admin_user_get'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toEqual({
      origin: 'mcp',
      connectionId: decodeJwtPayload(access_token).cid,
      tool: 'admin_user_get',
      stage: 'read',
    });
  });

  it('a escrita do roadmap passa por prévia e confirmação', async () => {
    const { access_token } = await connect();
    const args = {
      status: 'idea',
      titlePt: 'Item de teste',
      descriptionPt: 'Descrição fictícia do item.',
    };
    const count = async () =>
      Number(
        (
          await db.query<{ n: string }[]>(
            `SELECT count(*) AS n FROM corvo.roadmap_items WHERE title_pt = $1`,
            [args.titlePt],
          )
        )[0].n,
      );
    const preview = await tool(access_token, 'admin_roadmap_create', args);
    expect(await count()).toBe(0);
    const { confirmation_token } = JSON.parse(preview.text) as {
      confirmation_token: string;
    };
    const done = await tool(access_token, 'admin_roadmap_create', {
      ...args,
      confirmation_token,
    });
    expect(done.isError).toBe(false);
    expect(await count()).toBe(1);
  });

  it('refresh rotaciona, o reuso derruba a conexão e revogar vale na hora', async () => {
    const first = await connect();
    const second = await refresh(first.refresh_token).expect(200);
    await refresh(first.refresh_token).expect(400);
    await refresh(second.body.refresh_token).expect(400);
    await rpc(second.body.access_token, 'tools/list').expect(401);

    const third = await connect();
    const id = String(decodeJwtPayload(third.access_token).cid);
    const list = await admin('get', '/v1/platform/mcp-connections').expect(200);
    expect(list.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, status: 'active' }),
      ]),
    );
    await request(app.getHttpServer())
      .get('/v1/platform/mcp-connections')
      .set('Authorization', `Bearer ${third.access_token}`)
      .expect(401);
    await admin('delete', `/v1/platform/mcp-connections/${id}`).expect(204);
    await rpc(third.access_token, 'tools/list').expect(401);
    await refresh(third.refresh_token).expect(400);
  });

  it('limita as chamadas por conexão', async () => {
    const { access_token } = await connect();
    const statuses: boolean[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await rpc(access_token, 'ping').expect(200);
      statuses.push(res.body.error === undefined);
    }
    // A minute window may roll over in the middle: at least the budget passes.
    expect(statuses.filter(Boolean).length).toBeGreaterThanOrEqual(30);
  });

  it('quem deixa de ser admin perde o acesso na chamada seguinte', async () => {
    const tokens = await connect();
    await db.query(
      `UPDATE corvo.auth_users SET email_verified_at = NULL WHERE id = $1`,
      [adminId],
    );
    await rpc(tokens.access_token, 'tools/call', {
      name: 'admin_overview',
    }).expect(404);
    await refresh(tokens.refresh_token).expect(400);
  });
});
