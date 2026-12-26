import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which customer an external reference of an integration (a subscription, a customer id)
 * belongs to, so the next charge of it is invoiced without asking the client again. The
 * document is kept like `customers.tax_id` and the sale snapshot keep it. Also an index
 * to find a saved customer by e-mail (compared without case and spaces).
 */
export class CreateIntegrationCustomerLinks1797000000002 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.integration_customer_links (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL,
      connection_id uuid NOT NULL,
      environment varchar(10) NOT NULL,
      ref_kind varchar(40) NOT NULL,
      ref_value varchar(200) NOT NULL,
      tax_id varchar(14) NOT NULL,
      email varchar(255),
      confirmed_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_integration_customer_links_connection FOREIGN KEY (connection_id, tenant_id) REFERENCES ${s}.integration_connections (id, tenant_id) ON DELETE CASCADE,
      CONSTRAINT ck_integration_customer_links_environment CHECK (environment IN ('test', 'live')),
      CONSTRAINT uq_integration_customer_links_ref UNIQUE (tenant_id, connection_id, environment, ref_kind, ref_value)
    )`);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_integration_customer_links_tenant ON ${s}.integration_customer_links (tenant_id)`,
    );
    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    await runner.query(
      `ALTER TABLE ${s}.integration_customer_links ENABLE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `ALTER TABLE ${s}.integration_customer_links FORCE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${s}.integration_customer_links`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${s}.integration_customer_links USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_customers_email ON ${s}.customers (tenant_id, environment, (lower(btrim(email)))) WHERE email IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP INDEX IF EXISTS ${s}.idx_customers_email`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.integration_customer_links`);
  }
}
