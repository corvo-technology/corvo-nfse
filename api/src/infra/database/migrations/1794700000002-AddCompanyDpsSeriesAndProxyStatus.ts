import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The company now carries the series of its DPS numbering (`dps_series`) and the last verdict on
 * its proxy certificate (`proxy_status`, when it was checked, the last error text). Additive: every
 * existing company keeps series '1' (the sequence table holds '1' for all of them) and `unknown`.
 * The backfill reads the series from the company's current sequence row, so a row that ever held
 * another value is respected. The data step runs in system context because the tables are FORCE
 * ROW LEVEL SECURITY.
 */
export class AddCompanyDpsSeriesAndProxyStatus1794700000002 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const companies = `${s}.nfse_companies`;
    const sequences = `${s}.nfse_dps_sequences`;

    await runner.query(`ALTER TABLE ${companies}
      ADD COLUMN IF NOT EXISTS dps_series character varying(5) NOT NULL DEFAULT '1',
      ADD COLUMN IF NOT EXISTS proxy_status character varying(10) NOT NULL DEFAULT 'unknown',
      ADD COLUMN IF NOT EXISTS proxy_checked_at timestamptz,
      ADD COLUMN IF NOT EXISTS proxy_last_error text`);

    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);
    await runner.query(`UPDATE ${companies} c SET dps_series = q.series
      FROM ${sequences} q
      WHERE q.company_id = c.id AND q.series <> c.dps_series AND length(q.series) <= 5`);
    await runner.query(`SELECT set_config('app.system_context', 'off', false)`);

    await runner.query(
      `ALTER TABLE ${companies} ADD CONSTRAINT ck_nfse_companies_proxy_status CHECK ("proxy_status" IN ('unknown', 'ok', 'problem'))`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const companies = `${s}.nfse_companies`;
    await runner.query(
      `ALTER TABLE ${companies} DROP CONSTRAINT IF EXISTS ck_nfse_companies_proxy_status`,
    );
    await runner.query(`ALTER TABLE ${companies}
      DROP COLUMN IF EXISTS proxy_last_error,
      DROP COLUMN IF EXISTS proxy_checked_at,
      DROP COLUMN IF EXISTS proxy_status,
      DROP COLUMN IF EXISTS dps_series`);
  }
}
