import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Connections of the administrative MCP server. Platform tables (no tenant, no RLS,
 * no foreign keys), apart from `mcp_connections`, which belongs to a workspace.
 * Only hashes of codes and refresh tokens are stored.
 */
export class CreatePlatformMcp1798000000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`CREATE TABLE ${s}.platform_mcp_connections (
      id uuid PRIMARY KEY,
      auth_user_id uuid NOT NULL,
      client_id text NOT NULL,
      client_name text NOT NULL,
      scopes text[] NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL,
      last_used_at timestamptz,
      revoked_at timestamptz,
      revoked_reason varchar(40)
    )`);
    await runner.query(
      `CREATE INDEX idx_platform_mcp_connections_created ON ${s}.platform_mcp_connections (created_at DESC, id DESC)`,
    );
    await runner.query(`CREATE TABLE ${s}.platform_mcp_refresh_tokens (
      token_hash varchar(64) PRIMARY KEY,
      connection_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      used_at timestamptz
    )`);
    await runner.query(`CREATE TABLE ${s}.platform_mcp_authorization_codes (
      code_hash varchar(64) PRIMARY KEY,
      client_id text NOT NULL,
      auth_user_id uuid NOT NULL,
      redirect_uri text NOT NULL,
      scopes text[] NOT NULL,
      code_challenge varchar(200) NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      connection_id uuid
    )`);
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DROP TABLE IF EXISTS ${s}.platform_mcp_authorization_codes`,
    );
    await runner.query(`DROP TABLE IF EXISTS ${s}.platform_mcp_refresh_tokens`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.platform_mcp_connections`);
  }
}
