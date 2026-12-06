import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The invoice records which certificate signed it (`signing_certificate_id`), which one signed its
 * cancellation, and who asked for it (`requested_by_type` and `requested_by_id`: a user, an API key
 * or the system, never a tax id). Additive and nullable: every existing invoice keeps null. A
 * certificate that is deleted leaves the invoice with null (SET NULL), never blocks the delete.
 */
export class AddInvoiceSigningTrace1794700000004 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const invoices = `${s}.nfse_invoices`;
    await runner.query(`ALTER TABLE ${invoices}
      ADD COLUMN IF NOT EXISTS signing_certificate_id uuid,
      ADD COLUMN IF NOT EXISTS cancellation_certificate_id uuid,
      ADD COLUMN IF NOT EXISTS requested_by_type character varying(10),
      ADD COLUMN IF NOT EXISTS requested_by_id character varying(100)`);
    await runner.query(
      `ALTER TABLE ${invoices} ADD CONSTRAINT fk_nfse_invoices_signing_certificate FOREIGN KEY (signing_certificate_id) REFERENCES ${s}.nfse_certificates(id) ON DELETE SET NULL`,
    );
    await runner.query(
      `ALTER TABLE ${invoices} ADD CONSTRAINT fk_nfse_invoices_cancellation_certificate FOREIGN KEY (cancellation_certificate_id) REFERENCES ${s}.nfse_certificates(id) ON DELETE SET NULL`,
    );
    await runner.query(
      `ALTER TABLE ${invoices} ADD CONSTRAINT ck_nfse_invoices_requested_by_type CHECK ("requested_by_type" IS NULL OR "requested_by_type" IN ('user', 'agent', 'api_key', 'schedule', 'system'))`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_nfse_invoices_signing_certificate ON ${invoices} (signing_certificate_id)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const invoices = `${s}.nfse_invoices`;
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfse_invoices_signing_certificate`,
    );
    await runner.query(
      `ALTER TABLE ${invoices} DROP CONSTRAINT IF EXISTS ck_nfse_invoices_requested_by_type`,
    );
    await runner.query(
      `ALTER TABLE ${invoices} DROP CONSTRAINT IF EXISTS fk_nfse_invoices_cancellation_certificate`,
    );
    await runner.query(
      `ALTER TABLE ${invoices} DROP CONSTRAINT IF EXISTS fk_nfse_invoices_signing_certificate`,
    );
    await runner.query(`ALTER TABLE ${invoices}
      DROP COLUMN IF EXISTS requested_by_id,
      DROP COLUMN IF EXISTS requested_by_type,
      DROP COLUMN IF EXISTS cancellation_certificate_id,
      DROP COLUMN IF EXISTS signing_certificate_id`);
  }
}
