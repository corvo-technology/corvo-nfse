import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Marketplaces a company sells on (NT 2020.006 intermediary): name, CNPJ of the platform and the
 * company's store id there, saved once and picked in the new NF-e form. One row per CNPJ.
 */
export class CreateNfeMarketplaces1795000000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.nfe_marketplaces (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES ${s}.tenants(id) ON DELETE CASCADE,
      company_id uuid NOT NULL REFERENCES ${s}.nfse_companies(id) ON DELETE CASCADE,
      name varchar(60) NOT NULL,
      cnpj varchar(14) NOT NULL,
      store_id varchar(60) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT ck_nfe_marketplaces_cnpj CHECK (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
      CONSTRAINT uq_nfe_marketplaces_company_cnpj UNIQUE (company_id, cnpj)
    )`);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_nfe_marketplaces_tenant ON ${s}.nfe_marketplaces (tenant_id)`,
    );
    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    await runner.query(
      `ALTER TABLE ${s}.nfe_marketplaces ENABLE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `ALTER TABLE ${s}.nfe_marketplaces FORCE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${s}.nfe_marketplaces`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${s}.nfe_marketplaces USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `DROP TABLE IF EXISTS ${this.schema(runner)}.nfe_marketplaces`,
    );
  }
}
