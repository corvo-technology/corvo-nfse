import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Finding a note by the integrator's own reference (`externalId`, exact match) in NFS-e and in
 * NF-e/NFC-e. Both lists filter by tenant first, so the index is (tenant_id, external_id); only the
 * rows that have an externalId are in it. Built CONCURRENTLY so the tables keep taking writes while
 * it runs, which is why this migration opts out of the transaction (CONCURRENTLY cannot run in one;
 * the others stay atomic, see `migrationsTransactionMode: 'each'`). A build that was interrupted
 * leaves an invalid index with the same name: drop it and run the migration again. The `down` is a plain
 * DROP INDEX: TypeORM always reverts inside a transaction, and dropping an index is instant.
 */
export class IndexInvoiceExternalId1794100000000 implements MigrationInterface {
  transaction = false;

  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_nfse_invoices_external_id ON ${s}.nfse_invoices (tenant_id, external_id) WHERE external_id IS NOT NULL`,
    );
    await runner.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_nfe_documents_external_id ON ${s}.nfe_documents (tenant_id, external_id) WHERE external_id IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfe_documents_external_id`,
    );
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfse_invoices_external_id`,
    );
  }
}
