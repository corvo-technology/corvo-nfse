import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Platform tables of the admin MCP (no tenant, no RLS, no foreign keys). Read and
 * written with raw SQL by `TypeOrmPlatformMcpStore`; the entities describe the schema.
 */
@Entity('platform_mcp_connections')
@Index('idx_platform_mcp_connections_created', ['createdAt', 'id'])
export class PlatformMcpConnectionOrmEntity {
  @PrimaryColumn('uuid') id!: string;
  @Column({ type: 'uuid', name: 'auth_user_id' }) authUserId!: string;
  @Column({ type: 'text', name: 'client_id' }) clientId!: string;
  @Column({ type: 'text', name: 'client_name' }) clientName!: string;
  @Column({ type: 'text', array: true }) scopes!: string[];
  @Column({ type: 'timestamptz', name: 'created_at', default: () => 'now()' })
  createdAt!: Date;
  @Column({ type: 'timestamptz', name: 'expires_at' }) expiresAt!: Date;
  @Column({ type: 'timestamptz', name: 'last_used_at', nullable: true })
  lastUsedAt!: Date | null;
  @Column({ type: 'timestamptz', name: 'revoked_at', nullable: true })
  revokedAt!: Date | null;
  @Column({
    type: 'varchar',
    length: 40,
    name: 'revoked_reason',
    nullable: true,
  })
  revokedReason!: string | null;
}

@Entity('platform_mcp_refresh_tokens')
export class PlatformMcpRefreshTokenOrmEntity {
  @PrimaryColumn({ type: 'varchar', length: 64, name: 'token_hash' })
  tokenHash!: string;
  @Column({ type: 'uuid', name: 'connection_id' }) connectionId!: string;
  @Column({ type: 'timestamptz', name: 'created_at', default: () => 'now()' })
  createdAt!: Date;
  @Column({ type: 'timestamptz', name: 'used_at', nullable: true })
  usedAt!: Date | null;
}

@Entity('platform_mcp_authorization_codes')
export class PlatformMcpAuthorizationCodeOrmEntity {
  @PrimaryColumn({ type: 'varchar', length: 64, name: 'code_hash' })
  codeHash!: string;
  @Column({ type: 'text', name: 'client_id' }) clientId!: string;
  @Column({ type: 'uuid', name: 'auth_user_id' }) authUserId!: string;
  @Column({ type: 'text', name: 'redirect_uri' }) redirectUri!: string;
  @Column({ type: 'text', array: true }) scopes!: string[];
  @Column({ type: 'varchar', length: 200, name: 'code_challenge' })
  codeChallenge!: string;
  @Column({ type: 'timestamptz', name: 'expires_at' }) expiresAt!: Date;
  @Column({ type: 'timestamptz', name: 'consumed_at', nullable: true })
  consumedAt!: Date | null;
  @Column({ type: 'uuid', name: 'connection_id', nullable: true })
  connectionId!: string | null;
}
