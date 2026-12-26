import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Platform tables of the business watchdog (worker). Neither is tenant data, so, like
 * platform_admin_audit_events, they have no RLS and no foreign keys (the trail must outlive deleted tenants).
 *
 * - monitor_findings: one row per open problem (code + target). The unique index covers only open rows, so
 *   a problem that comes back after being resolved opens a new row.
 * - checkout_failures: a checkout that failed on our side or at the payment provider, so the watchdog can see it.
 */
export class CreateMonitorTables1794800000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.monitor_findings (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code varchar(60) NOT NULL,
        target_key varchar(200) NOT NULL,
        details jsonb NOT NULL DEFAULT '{}'::jsonb,
        first_seen_at timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        last_notified_at timestamptz,
        resolved_at timestamptz
      )
    `);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_monitor_findings_open ON ${s}.monitor_findings (code, target_key) WHERE resolved_at IS NULL`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_monitor_findings_resolved ON ${s}.monitor_findings (resolved_at DESC) WHERE resolved_at IS NOT NULL`,
    );
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.checkout_failures (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        provider varchar(10) NOT NULL,
        kind varchar(10) NOT NULL,
        reason varchar(200),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_checkout_failures_created ON ${s}.checkout_failures (created_at DESC)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.checkout_failures`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.monitor_findings`);
  }
}
