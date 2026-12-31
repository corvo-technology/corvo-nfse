import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Product invoice (NF-e) from the sales integrations: the kind of note of a connection (and of each
 * sale, fixed when the sale arrives), the marketplace of the connection and the link between a product
 * of the platform and a saved product. Additive: existing connections and sales stay `nfse`.
 */
export class AddIntegrationProductInvoice1798700000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`
      ALTER TABLE ${s}.integration_connections
        ADD COLUMN note_type varchar(10) NOT NULL DEFAULT 'nfse',
        ADD COLUMN nfe_marketplace_id uuid,
        ADD CONSTRAINT ck_integration_connections_note_type CHECK (note_type IN ('nfse', 'nfe')),
        ADD CONSTRAINT fk_integration_connections_marketplace FOREIGN KEY (nfe_marketplace_id)
          REFERENCES ${s}.nfe_marketplaces (id) ON DELETE SET NULL
    `);
    await runner.query(`
      ALTER TABLE ${s}.integration_operations
        ADD COLUMN note_type varchar(10) NOT NULL DEFAULT 'nfse',
        ADD CONSTRAINT ck_integration_operations_note_type CHECK (note_type IN ('nfse', 'nfe'))
    `);
    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.integration_product_links (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL,
      connection_id uuid NOT NULL,
      product_key varchar(300) NOT NULL,
      product_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_integration_product_links_connection FOREIGN KEY (connection_id, tenant_id) REFERENCES ${s}.integration_connections (id, tenant_id) ON DELETE CASCADE,
      CONSTRAINT fk_integration_product_links_product FOREIGN KEY (product_id) REFERENCES ${s}.service_favorites (id) ON DELETE CASCADE,
      CONSTRAINT uq_integration_product_links_key UNIQUE (tenant_id, connection_id, product_key)
    )`);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_integration_product_links_product ON ${s}.integration_product_links (product_id)`,
    );
    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    await runner.query(
      `ALTER TABLE ${s}.integration_product_links ENABLE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `ALTER TABLE ${s}.integration_product_links FORCE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${s}.integration_product_links`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${s}.integration_product_links USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.integration_product_links`);
    await runner.query(
      `ALTER TABLE ${s}.integration_operations DROP COLUMN note_type`,
    );
    await runner.query(
      `ALTER TABLE ${s}.integration_connections DROP COLUMN note_type, DROP COLUMN nfe_marketplace_id`,
    );
  }
}
