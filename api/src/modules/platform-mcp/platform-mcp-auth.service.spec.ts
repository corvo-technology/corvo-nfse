import type { ConfigService } from '@nestjs/config';
import * as jose from 'jose';
import type { PlatformAdminPolicy } from '@/modules/auth/application/platform-admin.policy';
import { McpAuthService } from '@/modules/mcp/mcp-auth.service';
import { isMcpClientId } from '@/modules/mcp/mcp-client-policy';
import { PlatformMcpAuthService } from './platform-mcp-auth.service';
import {
  PLATFORM_MCP_CLIENT_PREFIX,
  parsePlatformScopes,
} from './platform-mcp.constants';
import {
  PlatformMcpStore,
  type PlatformMcpCode,
  type PlatformMcpConnection,
} from './platform-mcp.store';
import { createHash } from 'node:crypto';

class MemoryStore extends PlatformMcpStore {
  codes = new Map<string, PlatformMcpCode>();
  connections = new Map<string, PlatformMcpConnection>();
  refresh = new Map<string, { connectionId: string; used: boolean }>();

  saveCode(code: Omit<PlatformMcpCode, 'consumedAt' | 'connectionId'>) {
    this.codes.set(code.codeHash, {
      ...code,
      consumedAt: null,
      connectionId: null,
    });
    return Promise.resolve();
  }
  findCode(hash: string) {
    return Promise.resolve(this.codes.get(hash) ?? null);
  }
  consumeCode(hash: string, connectionId: string) {
    const code = this.codes.get(hash)!;
    if (code.consumedAt) return Promise.resolve(false);
    Object.assign(code, { consumedAt: new Date(), connectionId });
    return Promise.resolve(true);
  }
  createConnection(c: PlatformMcpConnection, hash: string) {
    this.connections.set(c.id, { ...c });
    this.refresh.set(hash, { connectionId: c.id, used: false });
    return Promise.resolve();
  }
  findConnection(id: string) {
    return Promise.resolve(this.connections.get(id) ?? null);
  }
  listConnections() {
    return Promise.resolve([...this.connections.values()]);
  }
  revokeConnection(id: string) {
    const c = this.connections.get(id);
    if (!c || c.revokedAt) return Promise.resolve(false);
    c.revokedAt = new Date();
    return Promise.resolve(true);
  }
  findRefresh(hash: string) {
    const found = this.refresh.get(hash);
    return Promise.resolve(found ? { ...found } : null);
  }
  rotateRefresh(oldHash: string, newHash: string, connectionId: string) {
    const old = this.refresh.get(oldHash);
    if (!old || old.used) return Promise.resolve(false);
    old.used = true;
    this.refresh.set(newHash, { connectionId, used: false });
    return Promise.resolve(true);
  }
  touch() {
    return Promise.resolve();
  }
}

const ADMIN = '11111111-1111-4111-8111-111111111111';
const CLIENT = `${PLATFORM_MCP_CLIENT_PREFIX}abcdefghij`;
const REDIRECT = 'http://localhost:9999/callback';
const VERIFIER = 'v'.repeat(43);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const config = {
  getOrThrow: () => ({ jwtSecret: 'test-secret-with-32-characters!!' }),
} as unknown as ConfigService;

function setup() {
  const store = new MemoryStore();
  const admins = new Set([ADMIN]);
  const policy = {
    resolve: (id: string) =>
      Promise.resolve({ isAdmin: admins.has(id), email: 'a@example.com' }),
  } as unknown as PlatformAdminPolicy;
  const service = new PlatformMcpAuthService(store, policy, config);
  const code = () =>
    service.createAuthorizationCode({
      clientId: CLIENT,
      authUserId: ADMIN,
      redirectUri: REDIRECT,
      scopes: ['platform:read'],
      codeChallenge: CHALLENGE,
    });
  const exchange = (value: string) =>
    service.exchangeCode({
      code: value,
      codeVerifier: VERIFIER,
      clientId: CLIENT,
      clientName: 'Agent',
      redirectUri: REDIRECT,
    });
  const connect = async () => exchange(await code());
  return { store, admins, service, code, exchange, connect };
}

const UNAUTHORIZED = { status: 401 };

describe('PlatformMcpAuthService', () => {
  afterEach(() => jest.useRealTimers());

  it('os clientes OAuth do admin não são aceitos pelo MCP de clientes', () => {
    expect(isMcpClientId(CLIENT)).toBe(false);
  });

  it('platform:read sempre vem; platform:roadmap só quando marcado', () => {
    expect(parsePlatformScopes(undefined)).toEqual(['platform:read']);
    expect(parsePlatformScopes('platform:roadmap nfse:write')).toEqual([
      'platform:read',
      'platform:roadmap',
    ]);
  });

  it('o token tem audiência própria, dura 10 minutos e é recusado pelo MCP de clientes', async () => {
    const { connect, service } = setup();
    const tokens = await connect();
    const claims = jose.decodeJwt(tokens.accessToken);
    expect(claims.aud).toBe('corvo-platform-mcp');
    expect(claims.exp! - claims.iat!).toBe(600);
    expect(tokens.expiresIn).toBe(600);
    await expect(
      service.validateAccessToken(tokens.accessToken),
    ).resolves.toMatchObject({ authUserId: ADMIN });

    // The customers' validator stops at the signature, before any dependency.
    const customerMcp = Object.assign(
      Object.create(McpAuthService.prototype) as object,
      { config },
    ) as unknown as McpAuthService;
    await expect(
      customerMcp.validateAccessToken(tokens.accessToken),
    ).rejects.toMatchObject(UNAUTHORIZED);
  });

  it('um token do MCP de clientes não vale no admin, nem assinado com o segredo do app', async () => {
    const { service, connect, store } = setup();
    await connect();
    const [connection] = [...store.connections.values()];
    for (const audience of ['corvo-mcp', 'corvo-platform-mcp']) {
      const forged = await new jose.SignJWT({ cid: connection.id })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(ADMIN)
        .setAudience(audience)
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode('test-secret-with-32-characters!!'));
      await expect(service.validateAccessToken(forged)).rejects.toMatchObject(
        UNAUTHORIZED,
      );
    }
  });

  it('a política é consultada no código, na troca e no refresh', async () => {
    const { admins, code, exchange, connect, service } = setup();
    const issued = await code();
    const tokens = await connect();
    admins.clear();
    await expect(code()).rejects.toMatchObject(UNAUTHORIZED);
    await expect(exchange(issued)).rejects.toMatchObject(UNAUTHORIZED);
    await expect(service.refresh(tokens.refreshToken)).rejects.toMatchObject(
      UNAUTHORIZED,
    );
  });

  it('guarda só hashes', async () => {
    const { store, code, connect } = setup();
    const raw = await code();
    const tokens = await connect();
    const stored = JSON.stringify([
      [...store.codes],
      [...store.refresh],
      [...store.connections],
    ]);
    for (const secret of [raw, tokens.refreshToken, tokens.accessToken])
      expect(stored).not.toContain(secret);
  });

  it('código usado de novo revoga a conexão que abriu', async () => {
    const { code, exchange, service } = setup();
    const issued = await code();
    const tokens = await exchange(issued);
    await expect(exchange(issued)).rejects.toMatchObject(UNAUTHORIZED);
    await expect(
      service.validateAccessToken(tokens.accessToken),
    ).rejects.toMatchObject(UNAUTHORIZED);
  });

  it('refresh rotaciona; reusar o anterior revoga a conexão inteira', async () => {
    const { connect, service } = setup();
    const first = await connect();
    const second = await service.refresh(first.refreshToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);
    await expect(service.refresh(first.refreshToken)).rejects.toMatchObject(
      UNAUTHORIZED,
    );
    await expect(service.refresh(second.refreshToken)).rejects.toMatchObject(
      UNAUTHORIZED,
    );
    await expect(
      service.validateAccessToken(second.accessToken),
    ).rejects.toMatchObject(UNAUTHORIZED);
  });

  it('o prazo de 7 dias é absoluto: o refresh não o empurra', async () => {
    jest.useFakeTimers({ now: new Date('2027-01-01T00:00:00Z') });
    const { connect, service, store } = setup();
    let tokens = await connect();
    const [connection] = [...store.connections.values()];
    const end = connection.expiresAt.getTime();
    expect(end - Date.now()).toBe(7 * 24 * 3_600_000);

    jest.setSystemTime(end - 60_000);
    tokens = await service.refresh(tokens.refreshToken);
    expect(tokens.expiresIn).toBe(60);
    expect(connection.expiresAt.getTime()).toBe(end);

    jest.setSystemTime(end + 1000);
    await expect(service.refresh(tokens.refreshToken)).rejects.toMatchObject(
      UNAUTHORIZED,
    );
  });

  it('revogar vale na chamada seguinte', async () => {
    const { connect, service, store } = setup();
    const tokens = await connect();
    const connection = await service.validateAccessToken(tokens.accessToken);
    await store.revokeConnection(connection.id);
    await expect(
      service.validateAccessToken(tokens.accessToken),
    ).rejects.toMatchObject(UNAUTHORIZED);
    await expect(service.refresh(tokens.refreshToken)).rejects.toMatchObject(
      UNAUTHORIZED,
    );
  });
});
