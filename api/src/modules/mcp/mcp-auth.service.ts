import {
  runAsSystem,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { IOAuthClientRepository } from '@/modules/auth/domain/oauth-client.repository';
import {
  AccountAuditRecorder,
  SYSTEM_ACTOR,
} from '@/modules/account-audit/domain/account-audit';
import { ApplicationEventBus } from '@/shared/events/application-event-bus';
import { accountNotice } from '@/shared/events/account-notice.events';
import { ITenantMembershipRepository } from '@/modules/auth/domain/tenant-membership.repository';
import {
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomUUID } from 'crypto';
import * as jose from 'jose';
import { nanoid } from 'nanoid';
import { IOAuthAuthorizationCodeRepository } from '../auth/domain/oauth-authorization-code.repository';
import { IAuthSessionRepository } from '../auth/domain/auth-session.repository';
import type { AuthSession } from '../auth/domain/auth-session';
import type { McpConnection } from './domain/mcp-connection';
import {
  MCP_CONNECTION_REPOSITORY,
  type McpConnectionRepository,
} from './domain/mcp-connection.repository';
import { AuthConfig } from '@/infra/config/configuration.types';
import { MCP_CLIENT_ID, isMcpClientId } from './mcp-client-policy';

export { MCP_CLIENT_ID };

export interface TokenResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  refreshToken: string;
  scope: string;
}

export interface McpTokenPayload {
  sub: string;
  tenant_id: string;
  scopes: string[];
  environment?: 'test' | 'live';
  connection_id: string;
  aud?: string;
  session_id?: string;
}

export const MCP_TOKEN_AUDIENCE = 'corvo-mcp';
const ACCESS_TOKEN_TTL_SECONDS = 900;
const ACCESS_TOKEN_TTL = '15m';
const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
// Sliding window: every refresh pushes the expiry 90 days ahead, so a grant
// dies after 90 days without the app using it (or on explicit revoke)...
const REFRESH_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
// ...and in any case 180 days after the consent: the person authorizes again.
const REFRESH_SESSION_MAX_MS = 180 * 24 * 60 * 60 * 1000;
/**
 * A refresh token is exchanged once. Presented again within this window it is taken as the same
 * client racing itself (parallel requests, a lost response) and gets the very same new token;
 * after it, as a copied token, and the whole connection is revoked.
 */
export const REFRESH_REUSE_GRACE_MS = 30_000;
const CODE_SIZE = 32;
const REFRESH_TOKEN_SIZE = 48;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const invalidRefreshToken = () =>
  new UnauthorizedException({
    code: 'MCP_AUTH_INVALID',
    message: 'Invalid refresh token',
  });

const noConnection = () =>
  new UnauthorizedException({
    code: 'MCP_AUTH_INVALID',
    message: 'No active MCP connection for session',
  });

/**
 * PKCE S256 verification: BASE64URL(SHA256(code_verifier)) === code_challenge
 */
export function verifyCodeChallenge(
  codeVerifier: string,
  codeChallenge: string,
): boolean {
  const computed = createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');
  return computed === codeChallenge;
}

@Injectable()
export class McpAuthService {
  private readonly logger = new Logger(McpAuthService.name);

  constructor(
    private readonly codesRepo: IOAuthAuthorizationCodeRepository,
    private readonly sessionsRepo: IAuthSessionRepository,
    @Inject(MCP_CONNECTION_REPOSITORY)
    private readonly connectionsRepo: McpConnectionRepository,
    private readonly config: ConfigService,
    @Inject(ITenantMembershipRepository)
    private readonly memberships: ITenantMembershipRepository,
    @Inject(IOAuthClientRepository)
    private readonly clients: IOAuthClientRepository,
    private readonly eventBus: ApplicationEventBus,
    private readonly audit: AccountAuditRecorder,
  ) {}

  async createAuthorizationCode(params: {
    clientId: string;
    userId: string;
    tenantId: string;
    redirectUri: string;
    scope: string;
    codeChallenge: string;
    codeChallengeMethod: 'S256';
    environment?: 'test' | 'live';
  }): Promise<string> {
    return runAsSystem('oauth-bootstrap', async () => {
      await this.requireMembership(params.userId, params.tenantId);
      const rawCode = nanoid(CODE_SIZE);

      await this.codesRepo.save({
        id: randomUUID(),
        clientId: params.clientId,
        authUserId: params.userId,
        productKey: 'corvo',
        codeHash: sha256(rawCode),
        codeChallenge: params.codeChallenge,
        codeChallengeMethod: params.codeChallengeMethod,
        redirectUri: params.redirectUri,
        scope: params.scope,
        environment: params.environment ?? 'test',
        tenantId: params.tenantId,
        expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
        consumedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      return rawCode;
    });
  }

  async exchangeCode(params: {
    code: string;
    codeVerifier: string;
    clientId: string;
    redirectUri: string;
  }): Promise<TokenResponse> {
    return runAsSystem('oauth-bootstrap', async () => {
      const code = await this.codesRepo.findActiveByCodeHash(
        sha256(params.code),
      );

      if (!code || code.consumedAt || code.expiresAt.getTime() <= Date.now()) {
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Invalid or expired authorization code',
        });
      }
      if (code.clientId !== params.clientId || !isMcpClientId(code.clientId)) {
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Invalid OAuth client',
        });
      }
      if (code.redirectUri !== params.redirectUri) {
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'redirect_uri mismatch',
        });
      }
      if (!verifyCodeChallenge(params.codeVerifier, code.codeChallenge)) {
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'PKCE verification failed',
        });
      }
      if (!code.tenantId) {
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Authorization code has no tenant',
        });
      }

      await this.requireMembership(code.authUserId, code.tenantId);
      const consumed = await this.codesRepo.consume(
        code.id,
        code.authUserId,
        code.tenantId,
      );
      if (!consumed)
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Invalid or expired authorization code',
        });

      const rawRefreshToken = nanoid(REFRESH_TOKEN_SIZE);
      const session: AuthSession = {
        id: randomUUID(),
        authUserId: code.authUserId,
        clientId: code.clientId,
        kind: 'oauth_refresh',
        refreshTokenHash: sha256(rawRefreshToken),
        sessionTokenHash: null,
        activeTenantId: code.tenantId,
        revokedAt: null,
        expiresAt: new Date(Date.now() + REFRESH_SESSION_TTL_MS),
        absoluteExpiresAt: new Date(Date.now() + REFRESH_SESSION_MAX_MS),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await this.sessionsRepo.save(session);

      const scopes = code.scope.split(' ').filter((s) => s.length > 0);
      const connection = await this.attachConnection({
        authUserId: code.authUserId,
        tenantId: code.tenantId,
        clientId: code.clientId,
        sessionId: session.id,
        scopes,
        environment: code.environment ?? 'test',
      });
      const client = await this.clients.findById(code.clientId);
      await this.audit.record({
        tenantId: code.tenantId,
        environment: connection.environment,
        action: 'agent.connected',
        // The person who authorized it; the agent has not acted yet.
        actor: { type: 'user', id: code.authUserId },
        target: {
          type: 'agent_connection',
          id: connection.id,
          label: client?.name ?? 'Aplicativo de IA',
        },
        metadata: { scopes: scopes.join(' ') },
      });
      if (connection.environment === 'live') {
        this.eventBus.publishBestEffort(
          accountNotice(code.tenantId, {
            kind: 'mcp-connected',
            clientName: client?.name ?? 'Um aplicativo de IA',
          }),
        );
      }

      const accessToken = await this.signAccessToken({
        sub: code.authUserId,
        tenant_id: code.tenantId,
        scopes,
        connection_id: connection.id,
      });

      return {
        accessToken,
        tokenType: 'Bearer',
        expiresIn: ACCESS_TOKEN_TTL_SECONDS,
        refreshToken: rawRefreshToken,
        scope: code.scope,
      };
    });
  }

  async refreshTokens(refreshToken: string): Promise<TokenResponse> {
    return runAsSystem('oauth-bootstrap', async () => {
      const previousHash = sha256(refreshToken);
      const session =
        await this.sessionsRepo.findActiveByRefreshTokenHash(previousHash);
      if (!session) return this.reuseRefreshToken(refreshToken);

      const { connection, tenantId } = await this.requireRefreshable(session);
      if (!connection) throw noConnection();
      await this.requireMembership(session.authUserId, tenantId);

      const absolute =
        session.absoluteExpiresAt?.getTime() ??
        session.createdAt.getTime() + REFRESH_SESSION_MAX_MS;
      if (absolute <= Date.now()) throw invalidRefreshToken();

      const next = this.successorOf(refreshToken);
      const rotated = await this.sessionsRepo.rotateRefreshToken(
        session.id,
        tenantId,
        session.authUserId,
        session.clientId,
        previousHash,
        sha256(next),
        new Date(),
        new Date(Math.min(Date.now() + REFRESH_SESSION_TTL_MS, absolute)),
      );
      // Lost a simultaneous exchange of the same token.
      if (!rotated) return this.reuseRefreshToken(refreshToken);

      return this.refreshResponse(session, connection, next);
    });
  }

  /**
   * A token that is not the current one of an open session. Unknown, or of a closed session:
   * refused. Already exchanged: see REFRESH_REUSE_GRACE_MS.
   */
  private async reuseRefreshToken(
    refreshToken: string,
  ): Promise<TokenResponse> {
    const used = await this.sessionsRepo.findRotatedRefreshToken(
      sha256(refreshToken),
    );
    const session = used
      ? await this.sessionsRepo.findActiveById(used.sessionId)
      : null;
    if (!used || !session) throw invalidRefreshToken();
    const { connection, tenantId } = await this.requireRefreshable(session);

    if (Date.now() - used.rotatedAt.getTime() <= REFRESH_REUSE_GRACE_MS) {
      const next = this.successorOf(refreshToken);
      // Only while the successor is still the current token: never a second valid one.
      if (!connection || session.refreshTokenHash !== sha256(next))
        throw invalidRefreshToken();
      await this.requireMembership(session.authUserId, tenantId);
      return this.refreshResponse(session, connection, next);
    }

    this.logger.warn({
      event: 'mcp_refresh_token_reused',
      connectionId: connection?.id,
    });
    if (connection)
      await this.connectionsRepo.revoke(
        connection.id,
        tenantId,
        session.authUserId,
      );
    await this.sessionsRepo.revokeOAuthSession(
      session.id,
      tenantId,
      session.authUserId,
      session.clientId,
    );
    if (connection) {
      const client = await this.clients.findById(connection.clientId);
      await this.audit.record({
        tenantId,
        environment: connection.environment,
        action: 'agent.disconnected',
        actor: SYSTEM_ACTOR,
        target: {
          type: 'agent_connection',
          id: connection.id,
          label: client?.name ?? 'Aplicativo de IA',
        },
      });
    }
    throw invalidRefreshToken();
  }

  /** Throws unless this is an MCP refresh session; `connection` is null when it has none. */
  private async requireRefreshable(session: AuthSession) {
    const tenantId = session.activeTenantId;
    if (
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now() ||
      session.kind !== 'oauth_refresh' ||
      !isMcpClientId(session.clientId) ||
      !tenantId
    )
      throw invalidRefreshToken();
    const found = await this.connectionsRepo.findBySession(
      session.id,
      tenantId,
      session.authUserId,
      session.clientId,
    );
    return {
      tenantId,
      connection: found && !found.revokedAt ? found : null,
    };
  }

  /** Derived from the exchanged token, so that two exchanges of it can only agree. */
  private successorOf(refreshToken: string): string {
    return createHmac('sha512', this.jwtSecret())
      .update(`mcp-refresh-successor:${refreshToken}`)
      .digest('base64url')
      .slice(0, REFRESH_TOKEN_SIZE);
  }

  private async refreshResponse(
    session: AuthSession,
    connection: McpConnection,
    refreshToken: string,
  ): Promise<TokenResponse> {
    const accessToken = await this.signAccessToken({
      sub: session.authUserId,
      tenant_id: connection.tenantId,
      scopes: connection.scopes,
      connection_id: connection.id,
    });
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      scope: connection.scopes.join(' '),
    };
  }

  async validateAccessToken(token: string): Promise<McpTokenPayload> {
    let payload: jose.JWTPayload;
    try {
      ({ payload } = await jose.jwtVerify(token, this.jwtSecret(), {
        audience: MCP_TOKEN_AUDIENCE,
      }));
    } catch {
      throw new UnauthorizedException({
        code: 'MCP_AUTH_INVALID',
        message: 'Invalid or expired token',
      });
    }

    const tenantId =
      typeof payload.tenant_id === 'string' ? payload.tenant_id : '';
    const userId = typeof payload.sub === 'string' ? payload.sub : '';
    const connectionId =
      typeof payload.connection_id === 'string' ? payload.connection_id : '';
    try {
      requireTenantId(tenantId);
      requireTenantId(userId);
      requireTenantId(connectionId);
    } catch {
      throw new UnauthorizedException({
        code: 'MCP_AUTH_INVALID',
        message: 'Invalid token',
      });
    }
    return runWithTenant(tenantId, async () => {
      const connection = await this.connectionsRepo.findByIdAndOwner(
        connectionId,
        tenantId,
        userId,
      );
      if (
        !connection ||
        !isMcpClientId(connection.clientId) ||
        connection.revokedAt
      )
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Invalid or revoked connection',
        });
      const session = await this.sessionsRepo.findActiveById(
        connection.sessionId,
      );
      if (
        !session ||
        session.activeTenantId !== tenantId ||
        session.authUserId !== userId ||
        session.clientId !== connection.clientId ||
        session.kind !== 'oauth_refresh'
      )
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Invalid or revoked session',
        });
      await this.requireMembership(userId, tenantId);
      return {
        sub: userId,
        tenant_id: tenantId,
        scopes: connection.scopes,
        environment: connection.environment,
        connection_id: connection.id,
        session_id: session.id,
        aud: MCP_TOKEN_AUDIENCE,
      };
    });
  }

  async revokeSession(
    sessionId: string,
    tenantId: string,
    userId: string,
    clientId: string = MCP_CLIENT_ID,
  ): Promise<void> {
    requireTenantId(tenantId);
    await this.sessionsRepo.revokeOAuthSession(
      sessionId,
      tenantId,
      userId,
      clientId,
    );
  }

  /**
   * RFC 7009: revokes the connection of a refresh token, the current one or one already
   * exchanged (the client may not have stored the newest). An unknown token does nothing.
   */
  async revokeRefreshToken(refreshToken: string): Promise<void> {
    await runAsSystem('oauth-bootstrap', async () => {
      const hash = sha256(refreshToken);
      let session = await this.sessionsRepo.findActiveByRefreshTokenHash(hash);
      if (!session) {
        const used = await this.sessionsRepo.findRotatedRefreshToken(hash);
        session = used
          ? await this.sessionsRepo.findActiveById(used.sessionId)
          : null;
      }
      if (!session?.activeTenantId) return;
      const tenantId = session.activeTenantId;
      const connection = await this.connectionsRepo.findBySession(
        session.id,
        tenantId,
        session.authUserId,
        session.clientId,
      );
      if (connection && !connection.revokedAt)
        await this.connectionsRepo.revoke(
          connection.id,
          tenantId,
          session.authUserId,
        );
      await this.revokeSession(
        session.id,
        tenantId,
        session.authUserId,
        session.clientId,
      );
    });
  }

  /**
   * One connection per user, workspace and client (unique constraint): a
   * reconnect revokes the previous refresh session and reuses the row, which
   * keeps its usage counters.
   */
  private async attachConnection(params: {
    authUserId: string;
    tenantId: string;
    clientId: string;
    sessionId: string;
    scopes: string[];
    environment: 'test' | 'live';
  }): Promise<McpConnection> {
    const existing = await this.connectionsRepo.findAnyByUserTenantClient(
      params.authUserId,
      params.tenantId,
      params.clientId,
    );
    if (existing) {
      await this.sessionsRepo.revokeOAuthSession(
        existing.sessionId,
        params.tenantId,
        params.authUserId,
        params.clientId,
      );
      return this.connectionsRepo.reconnect(existing.id, params.tenantId, {
        authUserId: params.authUserId,
        sessionId: params.sessionId,
        scopes: params.scopes,
        environment: params.environment,
      });
    }
    const connection: McpConnection = {
      id: randomUUID(),
      authUserId: params.authUserId,
      tenantId: params.tenantId,
      clientId: params.clientId,
      sessionId: params.sessionId,
      scopes: params.scopes,
      environment: params.environment,
      revokedAt: null,
      lastUsedAt: null,
      grantedAt: new Date(),
      toolCallsCount: 0,
      invoicesIssuedCount: 0,
    };
    await this.connectionsRepo.insert(connection, params.tenantId);
    return connection;
  }

  private async requireMembership(
    userId: string,
    tenantId: string,
  ): Promise<void> {
    requireTenantId(tenantId);
    const membership = await this.memberships.findByAuthUserAndTenant(
      userId,
      tenantId,
    );
    if (!membership?.isActive)
      throw new UnauthorizedException({
        code: 'TENANT_ACCESS_DENIED',
        message: 'Tenant access denied',
      });
  }

  private async signAccessToken(
    payload: Omit<McpTokenPayload, 'aud'>,
  ): Promise<string> {
    return new jose.SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(ACCESS_TOKEN_TTL)
      .setAudience(MCP_TOKEN_AUDIENCE)
      .sign(this.jwtSecret());
  }

  private jwtSecret(): Uint8Array {
    const auth = this.config.getOrThrow<AuthConfig>('auth');
    return new TextEncoder().encode(auth.jwtSecret);
  }
}
