import type { PlatformMcpScope } from './platform-mcp.constants';

export interface PlatformMcpConnection {
  id: string;
  authUserId: string;
  clientId: string;
  clientName: string;
  scopes: PlatformMcpScope[];
  createdAt: Date;
  /** Absolute: set at consent, never moved. */
  expiresAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export type PlatformMcpRevokeReason = 'owner' | 'client' | 'reuse';

export interface PlatformMcpCode {
  codeHash: string;
  clientId: string;
  authUserId: string;
  redirectUri: string;
  scopes: PlatformMcpScope[];
  codeChallenge: string;
  expiresAt: Date;
  consumedAt: Date | null;
  connectionId: string | null;
}

/** Persistence of the administrative MCP (implemented in `TypeOrmPlatformMcpStore`). */
export abstract class PlatformMcpStore {
  abstract saveCode(
    code: Omit<PlatformMcpCode, 'consumedAt' | 'connectionId'>,
  ): Promise<void>;
  abstract findCode(codeHash: string): Promise<PlatformMcpCode | null>;
  /** Atomic: true for exactly one caller. */
  abstract consumeCode(
    codeHash: string,
    connectionId: string,
  ): Promise<boolean>;
  /** The connection and its first refresh token, or neither. */
  abstract createConnection(
    connection: PlatformMcpConnection,
    refreshHash: string,
  ): Promise<void>;
  abstract findConnection(id: string): Promise<PlatformMcpConnection | null>;
  abstract listConnections(limit: number): Promise<PlatformMcpConnection[]>;
  /** False when it did not exist or was already revoked. */
  abstract revokeConnection(
    id: string,
    reason: PlatformMcpRevokeReason,
  ): Promise<boolean>;
  abstract findRefresh(
    hash: string,
  ): Promise<{ connectionId: string; used: boolean } | null>;
  /** Marks `oldHash` used and stores `newHash`; false when `oldHash` was already used. */
  abstract rotateRefresh(
    oldHash: string,
    newHash: string,
    connectionId: string,
  ): Promise<boolean>;
  abstract touch(id: string): Promise<void>;
}
