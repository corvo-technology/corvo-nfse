import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The invoice records which certificate signed it (`signing_certificate_id`), which one signed its
 * cancellation, and who asked for it (`requested_by_type` and `requested_by_id`: a user, an API key
 * or the system, never a tax id). Additive and nullable: every existing invoice keeps null. A
 * certificate that is deleted leaves the invoice with null (SET NULL), never blocks the delete.
 *
 * `nfse_invoices` is the hottest table, so nothing here may hold a long lock on it: the foreign keys
 * and the CHECK are added NOT VALID (a brief lock, no scan) and validated afterwards (scan under a
 * lock that still lets writes through), and the index is built CONCURRENTLY, which is why the
 * migration opts out of the transaction (like `IndexInvoiceExternalId`). Without a transaction a
 * failure leaves the steps done so far, so each step is safe to run again. An interrupted index
 * build leaves an invalid index with the same name: drop it and run the migration again.
 */
export class AddInvoiceSigningTrace1794700000004 implements MigrationInterface {
  transaction = false;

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
    const guarded = async (name: string, definition: string) => {
      await runner.query(
        `ALTER TABLE ${invoices} DROP CONSTRAINT IF EXISTS ${name}`,
      );
      await runner.query(
        `ALTER TABLE ${invoices} ADD CONSTRAINT ${name} ${definition} NOT VALID`,
      );
      await runner.query(`ALTER TABLE ${invoices} VALIDATE CONSTRAINT ${name}`);
    };
    await guarded(
      'fk_nfse_invoices_signing_certificate',
      `FOREIGN KEY (signing_certificate_id) REFERENCES ${s}.nfse_certificates(id) ON DELETE SET NULL`,
    );
    await guarded(
      'fk_nfse_invoices_cancellation_certificate',
      `FOREIGN KEY (cancellation_certificate_id) REFERENCES ${s}.nfse_certificates(id) ON DELETE SET NULL`,
    );
    await guarded(
      'ck_nfse_invoices_requested_by_type',
      `CHECK ("requested_by_type" IS NULL OR "requested_by_type" IN ('user', 'agent', 'api_key', 'schedule', 'system'))`,
    );
    await runner.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_nfse_invoices_signing_certificate ON ${invoices} (signing_certificate_id)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const invoices = `${s}.nfse_invoices`;
    // TypeORM reverts inside a transaction, where CONCURRENTLY is refused: plain DROP there.
    const concurrently = runner.isTransactionActive ? '' : 'CONCURRENTLY ';
    await runner.query(
      `DROP INDEX ${concurrently}IF EXISTS ${s}.idx_nfse_invoices_signing_certificate`,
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
