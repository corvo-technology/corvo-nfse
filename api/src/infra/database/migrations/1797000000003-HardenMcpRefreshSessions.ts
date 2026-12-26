import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Refresh sessions of the MCP:
 * - `auth_sessions.absolute_expires_at`: the hard end of a grant, 180 days after the consent.
 *   Grants that already exist keep at least 30 days from the deploy, so none drops with it.
 * - `auth_rotated_refresh_tokens`: the hashes of refresh tokens already exchanged, to notice one
 *   being presented again. A platform table like `auth_sessions`, erased with the session.
 */
export class HardenMcpRefreshSessions1797000000003 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.auth_sessions ADD COLUMN IF NOT EXISTS absolute_expires_at timestamptz`,
    );
    await runner.query(`
      UPDATE ${s}.auth_sessions
         SET absolute_expires_at = GREATEST(created_at + interval '180 days', now() + interval '30 days')
       WHERE kind = 'oauth_refresh' AND revoked_at IS NULL AND absolute_expires_at IS NULL
    `);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.auth_rotated_refresh_tokens (
        token_hash text PRIMARY KEY,
        session_id uuid NOT NULL REFERENCES ${s}.auth_sessions (id) ON DELETE CASCADE,
        rotated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_auth_rotated_refresh_tokens_session ON ${s}.auth_rotated_refresh_tokens (session_id)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.auth_rotated_refresh_tokens`);
    await runner.query(
      `ALTER TABLE ${s}.auth_sessions DROP COLUMN IF EXISTS absolute_expires_at`,
    );
  }
}
