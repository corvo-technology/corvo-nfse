import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import * as jose from 'jose';
import type { AuthConfig } from '@/infra/config/configuration.types';
import { PlatformAdminPolicy } from '@/modules/auth/application/platform-admin.policy';
import { verifyCodeChallenge } from '@/modules/mcp/mcp-auth.service';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTHORIZATION_CODE_TTL_MS,
  CONNECTION_TTL_MS,
  PLATFORM_MCP_CLIENT_ID_PATTERN,
  PLATFORM_MCP_TOKEN_AUDIENCE,
  type PlatformMcpScope,
} from './platform-mcp.constants';
import {
  PlatformMcpStore,
  type PlatformMcpConnection,
} from './platform-mcp.store';

export interface PlatformMcpTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  scope: string;
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const secretToken = () => randomBytes(32).toString('base64url');

const invalid = () =>
  new UnauthorizedException({
    code: 'MCP_AUTH_INVALID',
    message: 'Invalid or expired credential',
  });

const isUuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/**
 * OAuth of the administrative MCP. The platform admin policy is asked at consent,
 * code exchange and refresh here, and on every request by the MCP endpoint.
 */
@Injectable()
export class PlatformMcpAuthService {
  constructor(
    private readonly store: PlatformMcpStore,
    private readonly policy: PlatformAdminPolicy,
    private readonly config: ConfigService,
  ) {}

  /** Call only after the consent checks (human session and e-mail code). */
  async createAuthorizationCode(input: {
    clientId: string;
    authUserId: string;
    redirectUri: string;
    scopes: PlatformMcpScope[];
    codeChallenge: string;
  }): Promise<string> {
    await this.requireAdmin(input.authUserId);
    const code = secretToken();
    await this.store.saveCode({
      ...input,
      codeHash: sha256(code),
      expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
    });
    return code;
  }

  async exchangeCode(input: {
    code: string;
    codeVerifier: string;
    clientId: string;
    clientName: string;
    redirectUri: string;
  }): Promise<PlatformMcpTokens> {
    const codeHash = sha256(input.code);
    const code = await this.store.findCode(codeHash);
    if (
      !code ||
      !PLATFORM_MCP_CLIENT_ID_PATTERN.test(input.clientId) ||
      code.clientId !== input.clientId ||
      code.redirectUri !== input.redirectUri ||
      !verifyCodeChallenge(input.codeVerifier, code.codeChallenge)
    )
      throw invalid();
    if (code.consumedAt) {
      // A replayed code ends whatever it had opened (RFC 6749 §4.1.2).
      if (code.connectionId)
        await this.store.revokeConnection(code.connectionId, 'reuse');
      throw invalid();
    }
    if (code.expiresAt.getTime() <= Date.now()) throw invalid();
    await this.requireAdmin(code.authUserId);
    const now = Date.now();
    const connection: PlatformMcpConnection = {
      id: randomUUID(),
      authUserId: code.authUserId,
      clientId: code.clientId,
      clientName: input.clientName,
      scopes: code.scopes,
      createdAt: new Date(now),
      expiresAt: new Date(now + CONNECTION_TTL_MS),
      lastUsedAt: null,
      revokedAt: null,
    };
    if (!(await this.store.consumeCode(codeHash, connection.id)))
      throw invalid();
    const refreshToken = secretToken();
    await this.store.createConnection(connection, sha256(refreshToken));
    return this.tokens(connection, refreshToken);
  }

  /** Rotates the refresh token. A token already rotated revokes the whole connection. */
  async refresh(
    refreshToken: string,
    clientId?: string,
  ): Promise<PlatformMcpTokens> {
    const oldHash = sha256(refreshToken);
    const found = await this.store.findRefresh(oldHash);
    if (!found) throw invalid();
    if (found.used) {
      await this.store.revokeConnection(found.connectionId, 'reuse');
      throw invalid();
    }
    const connection = await this.activeConnection(found.connectionId);
    if (clientId && clientId !== connection.clientId) throw invalid();
    await this.requireAdmin(connection.authUserId);
    const next = secretToken();
    if (
      !(await this.store.rotateRefresh(oldHash, sha256(next), connection.id))
    ) {
      // Lost a race against another use of the same token.
      await this.store.revokeConnection(connection.id, 'reuse');
      throw invalid();
    }
    return this.tokens(connection, next);
  }

  /** RFC 7009: revoking the refresh token ends the connection. Unknown tokens are ignored. */
  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    const found = await this.store.findRefresh(sha256(refreshToken));
    if (found) await this.store.revokeConnection(found.connectionId, 'client');
  }

  /**
   * Signature, audience and the live connection row, so a revocation takes
   * effect on the next request. It does not ask the admin policy: the MCP
   * endpoint does, so that a refused call is still audited.
   */
  async validateAccessToken(token: string): Promise<PlatformMcpConnection> {
    let payload: jose.JWTPayload;
    try {
      ({ payload } = await jose.jwtVerify(token, this.signingKey(), {
        audience: PLATFORM_MCP_TOKEN_AUDIENCE,
        algorithms: ['HS256'],
      }));
    } catch {
      throw invalid();
    }
    if (!isUuid(payload.cid) || !isUuid(payload.sub)) throw invalid();
    const connection = await this.activeConnection(payload.cid);
    if (connection.authUserId !== payload.sub) throw invalid();
    return connection;
  }

  private async activeConnection(id: string): Promise<PlatformMcpConnection> {
    const connection = await this.store.findConnection(id);
    if (
      !connection ||
      connection.revokedAt ||
      connection.expiresAt.getTime() <= Date.now()
    )
      throw invalid();
    return connection;
  }

  private async requireAdmin(authUserId: string): Promise<void> {
    if (!(await this.policy.resolve(authUserId)).isAdmin) throw invalid();
  }

  private async tokens(
    connection: PlatformMcpConnection,
    refreshToken: string,
  ): Promise<PlatformMcpTokens> {
    const now = Math.floor(Date.now() / 1000);
    const exp = Math.min(
      now + ACCESS_TOKEN_TTL_SECONDS,
      Math.floor(connection.expiresAt.getTime() / 1000),
    );
    const accessToken = await new jose.SignJWT({ cid: connection.id })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(connection.authUserId)
      .setIssuedAt(now)
      .setExpirationTime(exp)
      .setAudience(PLATFORM_MCP_TOKEN_AUDIENCE)
      .sign(this.signingKey());
    return {
      accessToken,
      expiresIn: exp - now,
      refreshToken,
      scope: connection.scopes.join(' '),
    };
  }

  /** Derived from JWT_SECRET, so no other verifier of the API accepts these tokens. */
  private signingKey(): Uint8Array {
    const { jwtSecret } = this.config.getOrThrow<AuthConfig>('auth');
    return createHmac('sha256', jwtSecret)
      .update(PLATFORM_MCP_TOKEN_AUDIENCE)
      .digest();
  }
}
