/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import './support/referral-env';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  apiKeyHeader,
  closeE2eApp,
  createSeededE2eApp,
  type E2eTestApp,
} from './support/e2e-app';
import {
  MCP_REDIRECT_URI,
  decodeJwtPayload,
  mcpRpc,
  mintToken,
  type MintedToken,
} from './support/mcp-e2e';
import { AuthOAuthClientOrmEntity } from '@/infra/persistence/typeorm/entities/auth.orm-entities';
import { AuthIdentityService } from '@/modules/auth/application/auth-identity.service';
import { MembershipService } from '@/modules/auth/application/membership.service';
import type { TenantMembershipRole } from '@/modules/auth/domain/permission';
import { IWorkspaceRepository } from '@/modules/auth/domain/workspace.repository';
import { REFERRAL_TERMS_VERSION } from '@/modules/referrals/domain/terms';
import { ReferralRepository } from '@/modules/referrals/domain/referral.repository';
import { OtpDeliveryGateway } from '@/modules/security/otp/application/otp-delivery.gateway';
import { TenantPlanService } from '@/modules/plans/application/tenant-plan.service';

jest.setTimeout(180_000);

const ACCOUNT_TOOLS = [
  'referral_link_create',
  'referral_list',
  'referral_payout_code',
  'referral_payout_request',
  'referral_summary',
  'team_invitation_cancel',
  'team_invite',
  'team_list',
  'team_member_remove',
  'team_member_role_update',
  'workspace_create',
  'workspace_list',
  'workspace_rename',
];
const ALL_SCOPES =
  'nfse:read nfse:write referral:read referral:write workspace:read workspace:manage';
const PIX_KEY = 'ana.pix@example.com';

describe('MCP referral, workspace and team tools (e2e)', () => {
  let ctx: E2eTestApp;
  let app: INestApplication;
  let dataSource: DataSource;
  let tenantId: string;
  let ownerId: string;
  let otherTenantId: string;
  let strangerId: string;
  let owner: MintedToken;
  let old: MintedToken;
  let code = '';
  let clients = 0;
  const schema = process.env.DB_SCHEMA ?? 'corvo';

  async function newMember(tenant: string, role: TenantMembershipRole) {
    const { user } = await app
      .get(AuthIdentityService)
      .findOrCreateUserByMagicLink(`e2e-${randomUUID()}@test.com`);
    await app
      .get(MembershipService)
      .create({ authUserId: user.id, tenantId: tenant, role });
    return user.id;
  }

  /** A connection of its own: one exists per person, workspace and client. */
  async function connect(
    authUserId: string,
    scopes: string,
    environment: 'test' | 'live' = 'test',
  ) {
    const clientId = `corvo-mcp-account${String(++clients).padStart(6, '0')}`;
    await dataSource.getRepository(AuthOAuthClientOrmEntity).insert({
      id: clientId,
      name: clientId,
      redirectUris: [MCP_REDIRECT_URI],
      scopes: ['nfse:read', 'nfse:write'],
      isFirstParty: false,
      isActive: true,
      tokenEndpointAuthMethod: 'none',
      grantTypes: ['authorization_code'],
    });
    const token = await mintToken(app, {
      authUserId,
      tenantId,
      scopes,
      clientId,
      environment,
    });
    return { ...token, clientId };
  }

  const post = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/v1/mcp')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  async function toolNames(token: string): Promise<string[]> {
    const res = await post(token, mcpRpc(1, 'tools/list')).expect(200);
    return (res.body.result.tools as Array<{ name: string }>).map(
      (tool) => tool.name,
    );
  }

  async function call(
    token: MintedToken,
    name: string,
    args: Record<string, unknown> = {},
  ) {
    const res = await post(
      token.accessToken,
      mcpRpc(2, 'tools/call', { name, arguments: args }),
    ).expect(200);
    const result = res.body.result as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    const text = result.content[0].text;
    return {
      isError: result.isError === true,
      text,
      data: result.isError ? undefined : JSON.parse(text),
    };
  }

  /** Preview, then the confirmed call with the same arguments. */
  async function confirmed(
    token: MintedToken,
    name: string,
    args: Record<string, unknown>,
  ) {
    const preview = await call(token, name, args);
    expect(preview.text).toContain('"status":"preview"');
    const confirmArgs = {
      ...args,
      confirm: true,
      confirmation_token: preview.data.confirmation_token as string,
    };
    return {
      preview,
      confirmArgs,
      result: await call(token, name, confirmArgs),
    };
  }

  const count = async (table: string, where = 'true', params: unknown[] = []) =>
    Number(
      (
        await dataSource.query<Array<{ n: string }>>(
          `SELECT count(*) AS n FROM "${schema}".${table} WHERE ${where}`,
          params,
        )
      )[0].n,
    );

  beforeAll(async () => {
    ctx = await createSeededE2eApp();
    app = ctx.app;
    dataSource = ctx.dataSource;
    tenantId = ctx.tenantId;
    ownerId = ctx.authUserId;
    await dataSource.query(
      `UPDATE "${schema}".tenants SET owner_user_id = $1, name = 'Matriz' WHERE id = $2`,
      [ownerId, tenantId],
    );
    otherTenantId = randomUUID();
    await app.get(TenantPlanService).getOrCreate(otherTenantId);
    strangerId = await newMember(otherTenantId, 'admin');

    jest
      .spyOn(app.get(OtpDeliveryGateway), 'send')
      .mockImplementation((_channel, input) => {
        code = input.code;
        return Promise.resolve();
      });

    owner = await connect(ownerId, ALL_SCOPES);
    old = await connect(ownerId, 'nfse:read nfse:write');
  });

  afterAll(async () => {
    await closeE2eApp(ctx);
  });

  describe('scopes', () => {
    it('neither lists nor runs the new tools for a connection without the new scopes, also after a refresh', async () => {
      const check = async (token: MintedToken) => {
        const names = await toolNames(token.accessToken);
        expect(names).toContain('nfse_issue');
        for (const name of ACCOUNT_TOOLS) {
          expect(names).not.toContain(name);
          const answer = await call(token, name, {});
          expect(answer.isError).toBe(true);
          expect(answer.text).toContain('não tem permissão');
        }
      };
      await check(old);

      const connection = old as MintedToken & { clientId: string };
      const refreshed = await request(app.getHttpServer())
        .post('/v1/mcp/token')
        .send({
          grant_type: 'refresh_token',
          refresh_token: old.refreshToken,
          client_id: connection.clientId,
          scope: ALL_SCOPES,
        })
        .expect(200);
      expect(refreshed.body.scope).toBe('nfse:read nfse:write');
      expect(
        decodeJwtPayload(refreshed.body.access_token as string).scopes,
      ).toEqual(['nfse:read', 'nfse:write']);
      await check({
        ...old,
        accessToken: refreshed.body.access_token as string,
      });
    });

    it('lists them all for a connection that was granted the scopes', async () => {
      expect(await toolNames(owner.accessToken)).toEqual(
        expect.arrayContaining(ACCOUNT_TOOLS),
      );
    });

    it('lets a read-only member read but change nothing', async () => {
      const viewerId = await newMember(tenantId, 'viewer');
      const viewer = await connect(viewerId, ALL_SCOPES);
      expect((await call(viewer, 'workspace_list')).isError).toBe(false);
      expect((await call(viewer, 'referral_summary')).isError).toBe(false);
      for (const [name, args] of [
        ['workspace_create', { name: 'Nova' }],
        ['workspace_rename', { name: 'Nova' }],
        ['team_list', {}],
        ['team_invite', { email: 'x@example.com', name: 'X', role: 'viewer' }],
        ['team_member_remove', { member_id: ownerId }],
        ['referral_link_create', {}],
        ['referral_payout_code', { pix_key: PIX_KEY }],
        ['referral_payout_request', { challenge_id: randomUUID(), code: '1' }],
      ] as const) {
        const answer = await call(viewer, name, args);
        expect(answer.isError).toBe(true);
        expect(answer.text).toContain('Seu papel');
      }
    });

    it('cuts off a person who lost access', async () => {
      const adminId = await newMember(tenantId, 'admin');
      const admin = await connect(adminId, ALL_SCOPES);
      expect((await call(admin, 'team_list')).isError).toBe(false);
      await confirmed(owner, 'team_member_remove', { member_id: adminId });
      await post(admin.accessToken, mcpRpc(1, 'tools/list')).expect(401);
    });
  });

  describe('workspaces', () => {
    it('lists only the name and the role of the other workspaces', async () => {
      const id = randomUUID();
      await app.get(TenantPlanService).getOrCreate(id);
      await app
        .get(MembershipService)
        .create({ authUserId: ownerId, tenantId: id, role: 'developer' });
      const { data } = await call(owner, 'workspace_list');
      expect(data.workspaces).toContainEqual({
        name: 'Matriz',
        role: 'admin',
        current: true,
        id: tenantId,
      });
      const other = (data.workspaces as Array<Record<string, unknown>>).find(
        (item) => !item.current,
      )!;
      expect(Object.keys(other).sort()).toEqual(['current', 'name', 'role']);
    });

    it('creates one workspace per confirmation and leaves the connection where it was', async () => {
      const refused = await call(owner, 'workspace_create', { name: 'Filial' });
      expect(refused.text).toContain('WORKSPACE_PLAN_REQUIRED');

      jest
        .spyOn(app.get(IWorkspaceRepository, { strict: false }), 'ownedPlans')
        .mockResolvedValue([
          {
            tenantId,
            planSlug: 'solo',
            status: 'active',
            paidUntil: new Date(Date.now() + 86_400_000),
          },
        ]);
      const { confirmArgs, result } = await confirmed(
        owner,
        'workspace_create',
        { name: 'Filial' },
      );
      expect(result.data.message).toContain('connects Corvo again');
      const again = await call(owner, 'workspace_create', confirmArgs);
      expect(again.data.workspace.id).toBe(result.data.workspace.id);
      expect(await count('tenants', `name = 'Filial'`)).toBe(1);
      expect(
        await count('mcp_connections', 'id = $1 AND tenant_id = $2', [
          owner.connectionId,
          tenantId,
        ]),
      ).toBe(1);
    });

    it('renames only the workspace of the connection', async () => {
      const { result } = await confirmed(owner, 'workspace_rename', {
        name: 'Matriz SP',
      });
      expect(result.data.workspace).toEqual({
        id: tenantId,
        name: 'Matriz SP',
      });
      expect(await count('tenants', `name = 'Matriz SP'`)).toBe(1);
    });

    it('does not reach the team of another workspace', async () => {
      const list = await call(owner, 'team_list');
      expect(list.text).not.toContain(strangerId);
      for (const [name, args] of [
        ['team_member_remove', { member_id: strangerId }],
        ['team_member_role_update', { member_id: strangerId, role: 'viewer' }],
      ] as const) {
        const answer = await call(owner, name, args);
        expect(answer.text).toContain('MEMBER_NOT_FOUND');
      }
      const invitationId = randomUUID();
      const answer = await call(owner, 'team_invitation_cancel', {
        invitation_id: invitationId,
      });
      expect(answer.text).toContain('INVITATION_NOT_FOUND');
      expect(
        await count(
          'tenant_memberships',
          'tenant_id = $1 AND auth_user_id = $2 AND is_active',
          [otherTenantId, strangerId],
        ),
      ).toBe(1);
    });

    it('protects the owner, and nobody changes their own role', async () => {
      const adminId = await newMember(tenantId, 'admin');
      const admin = await connect(adminId, ALL_SCOPES);
      for (const [name, args] of [
        ['team_member_remove', { member_id: ownerId }],
        ['team_member_role_update', { member_id: ownerId, role: 'viewer' }],
      ] as const)
        expect((await call(admin, name, args)).isError).toBe(true);
      const self = await call(admin, 'team_member_role_update', {
        member_id: adminId,
        role: 'viewer',
      });
      expect(self.text).toContain('CANNOT_CHANGE_OWN_ROLE');
      expect(
        await count(
          'tenant_memberships',
          `tenant_id = $1 AND auth_user_id = $2 AND is_active AND role = 'admin'`,
          [tenantId, ownerId],
        ),
      ).toBe(1);
    });

    it('invites, changes a role and cancels, each only after the confirmation', async () => {
      const args = {
        email: `convite-${randomUUID()}@test.com`,
        name: 'Bia',
        role: 'viewer',
      };
      const preview = await call(owner, 'team_invite', args);
      expect(preview.data.status).toBe('preview');
      expect((await call(owner, 'team_list')).text).not.toContain(args.email);
      const { result } = await confirmed(owner, 'team_invite', args);
      expect(result.data.invitation.email).toBe(args.email);

      await confirmed(owner, 'team_invitation_cancel', {
        invitation_id: result.data.invitation.id,
      });
      expect((await call(owner, 'team_list')).text).not.toContain(args.email);

      const memberId = await newMember(tenantId, 'developer');
      const changed = await confirmed(owner, 'team_member_role_update', {
        member_id: memberId,
        role: 'billing',
      });
      expect(changed.result.data.member).toEqual({
        id: memberId,
        role: 'billing',
      });
    });
  });

  describe('referral', () => {
    it('never creates the link without the terms in force and a confirmation', async () => {
      const none = await call(owner, 'referral_link_create');
      expect(none.data.status).toBe('terms_required');
      expect(none.data.terms_version).toBe(REFERRAL_TERMS_VERSION);
      expect(none.data.terms_url).toContain('/referral-terms');
      const stale = await call(owner, 'referral_link_create', {
        terms_version: '2020-01-01',
        confirm: true,
      });
      expect(stale.data.status).toBe('terms_required');
      const preview = await call(owner, 'referral_link_create', {
        terms_version: REFERRAL_TERMS_VERSION,
      });
      expect(preview.data.status).toBe('preview');
      expect(await count('referral_participants')).toBe(0);

      const { result } = await confirmed(owner, 'referral_link_create', {
        terms_version: REFERRAL_TERMS_VERSION,
      });
      expect(result.data.link).toMatch(/\/r\/[\w-]+$/);
      expect((await call(owner, 'referral_summary')).data.link).toBe(
        result.data.link,
      );
    });

    it('asks a payout only with the e-mailed code, after a confirmation, once', async () => {
      const repository: ReferralRepository = app.get(ReferralRepository, {
        strict: false,
      });
      const balance: ReferralRepository['balance'] =
        repository.balance.bind(repository);
      jest.spyOn(repository, 'balance').mockImplementation(async (...args) => ({
        ...(await balance(...args)),
        availableCents: 5_000,
      }));

      const sent = await call(owner, 'referral_payout_code', {
        pix_key: PIX_KEY,
      });
      expect(code).toMatch(/^\d{6}$/);
      expect(sent.text).not.toContain(code);
      expect(sent.text).not.toContain(PIX_KEY);
      const base = {
        pix_key: PIX_KEY,
        challenge_id: sent.data.challenge_id as string,
      };

      const without = await call(owner, 'referral_payout_request', base);
      expect(without.text).toContain('REFERRAL_CODE_REQUIRED');

      const wrong = await confirmed(owner, 'referral_payout_request', {
        ...base,
        code: code === '000000' ? '111111' : '000000',
      });
      expect(wrong.result.text).toContain('REFERRAL_CODE_INVALID');
      expect(await count('referral_payouts')).toBe(0);

      const { preview, confirmArgs, result } = await confirmed(
        owner,
        'referral_payout_request',
        { ...base, code },
      );
      expect(preview.data.preview).toMatchObject({ amount_cents: 5_000 });
      expect(preview.text).not.toContain(PIX_KEY);
      expect(result.data.payout.amountCents).toBe(5_000);
      const again = await call(owner, 'referral_payout_request', confirmArgs);
      expect(again.data.confirmation_replayed).toBe(true);
      expect(await count('referral_payouts')).toBe(1);

      const list = await call(owner, 'referral_list');
      expect(list.data.payouts).toHaveLength(1);
      expect(list.text).not.toContain(PIX_KEY);
    });
  });

  describe('API keys', () => {
    it.each([
      ['get', '/v1/referrals/me'],
      ['get', '/v1/referrals/payouts'],
      ['post', '/v1/referrals/link'],
      ['post', '/v1/referrals/payouts'],
      ['patch', '/v1/workspaces/current'],
    ] as const)('%s %s refuses x-api-key', async (method, path) => {
      await request(app.getHttpServer())
        [method](path)
        .set(apiKeyHeader(ctx.apiKey))
        .set('Idempotency-Key', randomUUID())
        .send({ name: 'Nova', termsVersion: REFERRAL_TERMS_VERSION })
        .expect(403);
    });

    it('post /v1/workspaces accepts x-api-key and never creates a key', async () => {
      const response = await request(app.getHttpServer())
        .post('/v1/workspaces')
        .set(apiKeyHeader(ctx.apiKey))
        .send({ name: 'Nova' })
        .expect(201);
      const keys: unknown[] = await ctx.dataSource.query(
        `SELECT 1 FROM "${process.env.DB_SCHEMA}".api_keys WHERE tenant_id = $1`,
        [response.body.data.id],
      );
      expect(keys).toEqual([]);
    });
  });
});
