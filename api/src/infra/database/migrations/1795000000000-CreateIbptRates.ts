import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Platform cache of the IBPT approximate-tax rates fetched from the official API, one row per
 * NCM x ex x UF. Not tenant data (every tenant reads the same rates), so, like monitor_findings,
 * it has no RLS and no foreign keys. The runtime role gets the usual default privileges.
 */
export class CreateIbptRates1795000000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS ${s}.ibpt_rates (
        ncm varchar(8) NOT NULL,
        ex smallint NOT NULL DEFAULT 0,
        uf char(2) NOT NULL,
        nacional numeric(7,2) NOT NULL,
        estadual numeric(7,2) NOT NULL,
        importado numeric(7,2) NOT NULL,
        municipal numeric(7,2) NOT NULL,
        versao varchar(20) NOT NULL,
        vigencia_inicio date NOT NULL,
        vigencia_fim date NOT NULL,
        chave varchar(20),
        fonte varchar(100),
        fetched_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_ibpt_rates_ncm_ex_uf UNIQUE (ncm, ex, uf)
      )
    `);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_ibpt_rates_vigencia_fim ON ${s}.ibpt_rates (vigencia_fim)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.ibpt_rates`);
  }
}
