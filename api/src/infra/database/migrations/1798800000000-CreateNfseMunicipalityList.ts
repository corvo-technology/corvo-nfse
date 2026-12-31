import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The last good list of municipalities on the national NFS-e standard, refreshed daily from the
 * Receita's public panel. Platform public data (the same for every tenant and for visitors), so,
 * like ibpt_rates, it has no RLS and no foreign keys.
 *
 * One row. It is created empty: `refreshed_at` starts at the migration, so the watchdog also warns
 * when the first refresh never succeeds.
 */
export class CreateNfseMunicipalityList1798800000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.nfse_municipality_list (
        id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        rows jsonb,
        panel_date date,
        refreshed_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((rows IS NULL) = (panel_date IS NULL))
      )
    `);
    await runner.query(
      `INSERT INTO ${s}.nfse_municipality_list (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.nfse_municipality_list`);
  }
}
