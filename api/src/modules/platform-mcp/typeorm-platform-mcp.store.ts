import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import type { PlatformMcpScope } from './platform-mcp.constants';
import {
  PlatformMcpStore,
  type PlatformMcpCode,
  type PlatformMcpConnection,
  type PlatformMcpRevokeReason,
} from './platform-mcp.store';

interface ConnectionRow {
  id: string;
  auth_user_id: string;
  client_id: string;
  client_name: string;
  scopes: PlatformMcpScope[];
  created_at: Date;
  expires_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

interface CodeRow {
  code_hash: string;
  client_id: string;
  auth_user_id: string;
  redirect_uri: string;
  scopes: PlatformMcpScope[];
  code_challenge: string;
  expires_at: Date;
  consumed_at: Date | null;
  connection_id: string | null;
}

const toConnection = (r: ConnectionRow): PlatformMcpConnection => ({
  id: r.id,
  authUserId: r.auth_user_id,
  clientId: r.client_id,
  clientName: r.client_name,
  scopes: r.scopes,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  lastUsedAt: r.last_used_at,
  revokedAt: r.revoked_at,
});

const CONNECTION_COLUMNS = `id, auth_user_id, client_id, client_name, scopes,
  created_at, expires_at, last_used_at, revoked_at`;

@Injectable()
export class TypeOrmPlatformMcpStore extends PlatformMcpStore {
  private readonly connections: string;
  private readonly refreshTokens: string;
  private readonly codes: string;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {
    super();
    const t = schemaQualifier(dataSource);
    this.connections = t('platform_mcp_connections');
    this.refreshTokens = t('platform_mcp_refresh_tokens');
    this.codes = t('platform_mcp_authorization_codes');
  }

  private query<R>(sql: string, params: unknown[] = []): Promise<R[]> {
    return runWithoutDatabaseScope(() =>
      this.dataSource.query<R[]>(sql, params),
    );
  }

  private transaction<T>(work: (m: EntityManager) => Promise<T>): Promise<T> {
    return runWithoutDatabaseScope(() => this.dataSource.transaction(work));
  }

  async saveCode(
    code: Omit<PlatformMcpCode, 'consumedAt' | 'connectionId'>,
  ): Promise<void> {
    await this.query(
      `INSERT INTO ${this.codes}
         (code_hash, client_id, auth_user_id, redirect_uri, scopes, code_challenge, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        code.codeHash,
        code.clientId,
        code.authUserId,
        code.redirectUri,
        code.scopes,
        code.codeChallenge,
        code.expiresAt,
      ],
    );
  }

  async findCode(codeHash: string): Promise<PlatformMcpCode | null> {
    const [r] = await this.query<CodeRow>(
      `SELECT code_hash, client_id, auth_user_id, redirect_uri, scopes, code_challenge,
              expires_at, consumed_at, connection_id
         FROM ${this.codes} WHERE code_hash = $1`,
      [codeHash],
    );
    return r
      ? {
          codeHash: r.code_hash,
          clientId: r.client_id,
          authUserId: r.auth_user_id,
          redirectUri: r.redirect_uri,
          scopes: r.scopes,
          codeChallenge: r.code_challenge,
          expiresAt: r.expires_at,
          consumedAt: r.consumed_at,
          connectionId: r.connection_id,
        }
      : null;
  }

  async consumeCode(codeHash: string, connectionId: string): Promise<boolean> {
    const rows = await this.query<unknown>(
      `WITH consumed AS (
         UPDATE ${this.codes} SET consumed_at = now(), connection_id = $2
          WHERE code_hash = $1 AND consumed_at IS NULL RETURNING 1)
       SELECT * FROM consumed`,
      [codeHash, connectionId],
    );
    return rows.length === 1;
  }

  async createConnection(
    c: PlatformMcpConnection,
    refreshHash: string,
  ): Promise<void> {
    await this.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO ${this.connections}
           (id, auth_user_id, client_id, client_name, scopes, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          c.id,
          c.authUserId,
          c.clientId,
          c.clientName,
          c.scopes,
          c.createdAt,
          c.expiresAt,
        ],
      );
      await manager.query(
        `INSERT INTO ${this.refreshTokens} (token_hash, connection_id) VALUES ($1, $2)`,
        [refreshHash, c.id],
      );
    });
  }

  async findConnection(id: string): Promise<PlatformMcpConnection | null> {
    const [row] = await this.query<ConnectionRow>(
      `SELECT ${CONNECTION_COLUMNS} FROM ${this.connections} WHERE id = $1`,
      [id],
    );
    return row ? toConnection(row) : null;
  }

  async listConnections(limit: number): Promise<PlatformMcpConnection[]> {
    const rows = await this.query<ConnectionRow>(
      `SELECT ${CONNECTION_COLUMNS} FROM ${this.connections}
        ORDER BY created_at DESC, id DESC LIMIT $1`,
      [limit],
    );
    return rows.map(toConnection);
  }

  async revokeConnection(
    id: string,
    reason: PlatformMcpRevokeReason,
  ): Promise<boolean> {
    const rows = await this.query<unknown>(
      `WITH revoked AS (
         UPDATE ${this.connections} SET revoked_at = now(), revoked_reason = $2
          WHERE id = $1 AND revoked_at IS NULL RETURNING 1)
       SELECT * FROM revoked`,
      [id, reason],
    );
    return rows.length === 1;
  }

  async findRefresh(
    hash: string,
  ): Promise<{ connectionId: string; used: boolean } | null> {
    const [row] = await this.query<{ connection_id: string; used: boolean }>(
      `SELECT connection_id, used_at IS NOT NULL AS used
         FROM ${this.refreshTokens} WHERE token_hash = $1`,
      [hash],
    );
    return row ? { connectionId: row.connection_id, used: row.used } : null;
  }

  async rotateRefresh(
    oldHash: string,
    newHash: string,
    connectionId: string,
  ): Promise<boolean> {
    return this.transaction(async (manager) => {
      const used = await manager.query<unknown[]>(
        `WITH used AS (
           UPDATE ${this.refreshTokens} SET used_at = now()
            WHERE token_hash = $1 AND connection_id = $2 AND used_at IS NULL RETURNING 1)
         SELECT * FROM used`,
        [oldHash, connectionId],
      );
      if (used.length !== 1) return false;
      await manager.query(
        `INSERT INTO ${this.refreshTokens} (token_hash, connection_id) VALUES ($1, $2)`,
        [newHash, connectionId],
      );
      return true;
    });
  }

  async touch(id: string): Promise<void> {
    await this.query(
      `UPDATE ${this.connections} SET last_used_at = now() WHERE id = $1`,
      [id],
    );
  }
}
