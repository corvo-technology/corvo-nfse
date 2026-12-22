import { AuthSession } from './auth-session';

export abstract class IAuthSessionRepository {
  /** Replaces the refresh token hash and remembers the old one, in one transaction. */
  abstract rotateRefreshToken(
    id: string,
    tenantId: string,
    authUserId: string,
    clientId: string,
    previousHash: string,
    nextHash: string,
    now?: Date,
    nextExpiresAt?: Date,
  ): Promise<boolean>;
  /** The session of a refresh token that was already exchanged. */
  abstract findRotatedRefreshToken(
    refreshTokenHash: string,
  ): Promise<{ sessionId: string; rotatedAt: Date } | null>;
  abstract revokeOAuthSession(
    id: string,
    tenantId: string,
    authUserId: string,
    clientId: string,
  ): Promise<void>;
  abstract revokeTenantSession(
    id: string,
    tenantId: string,
    authUserId: string,
  ): Promise<void>;
  abstract findById(id: string): Promise<AuthSession | null>;
  abstract findActiveById(id: string, now?: Date): Promise<AuthSession | null>;
  abstract findActiveByRefreshTokenHash(
    refreshTokenHash: string,
    now?: Date,
  ): Promise<AuthSession | null>;
  abstract findActiveBySessionTokenHash(
    hash: string,
    now?: Date,
  ): Promise<AuthSession | null>;
  abstract revokeAllForUser(
    authUserId: string,
    reason: string,
    exceptSessionId?: string,
  ): Promise<number>;
  /** Ends a browser session. A single conditional UPDATE: it never rewrites other columns. */
  abstract revokeById(id: string): Promise<void>;
  /**
   * Changes the active tenant of a browser session that is still open. One conditional
   * UPDATE (`revoked_at IS NULL`), so a session revoked meanwhile is never reopened.
   * Returns false when the session was no longer open.
   */
  abstract setActiveTenantIfOpen(
    id: string,
    tenantId: string,
  ): Promise<boolean>;
  /** Ends every MCP connection (and its session) a member holds in a tenant. */
  abstract revokeMcpAccess(authUserId: string, tenantId: string): Promise<void>;
  abstract save(session: AuthSession): Promise<AuthSession>;
  abstract update(session: AuthSession): Promise<AuthSession>;
}
