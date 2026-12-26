import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Permanent download links of the notes (NFS-e, NF-e, NFC-e), the ones the e-mail carries instead of
 * attachments. Only the hash of the token is searched; the token itself is kept encrypted so that
 * sending the e-mail again rebuilds the same link. One active link per note (revoked ones stay).
 */
export class CreateInvoiceDownloadLinks1794000000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.invoice_download_links (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES ${s}.tenants(id) ON DELETE CASCADE,
      environment varchar(4) NOT NULL,
      invoice_kind varchar(4) NOT NULL,
      invoice_id uuid NOT NULL,
      token_hash char(64) NOT NULL,
      token_ciphertext text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      revoked_at timestamptz NULL,
      CONSTRAINT ck_invoice_download_links_kind CHECK (invoice_kind IN ('nfse', 'nfe', 'nfce')),
      CONSTRAINT ck_invoice_download_links_environment CHECK (environment IN ('test', 'live'))
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_download_links_token_hash ON ${s}.invoice_download_links (token_hash)`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_download_links_active ON ${s}.invoice_download_links (tenant_id, invoice_kind, invoice_id) WHERE revoked_at IS NULL`,
    );
    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    await runner.query(
      `ALTER TABLE ${s}.invoice_download_links ENABLE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `ALTER TABLE ${s}.invoice_download_links FORCE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${s}.invoice_download_links`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${s}.invoice_download_links USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `DROP TABLE IF EXISTS ${this.schema(runner)}.invoice_download_links`,
    );
  }
}
