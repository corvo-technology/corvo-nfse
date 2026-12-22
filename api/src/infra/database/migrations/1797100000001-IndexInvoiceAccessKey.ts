import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Asked before a note returned by the government is accepted, across workspaces. Built
 * CONCURRENTLY, like `1794100000000-IndexInvoiceExternalId`, so the table keeps taking writes: it
 * runs outside a transaction, and a build that was interrupted leaves an invalid index with the
 * same name (drop it and run the migration again).
 */
export class IndexInvoiceAccessKey1797100000001 implements MigrationInterface {
  transaction = false;

  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_nfse_invoices_access_key ON ${this.schema(runner)}.nfse_invoices (access_key) WHERE access_key IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `DROP INDEX IF EXISTS ${this.schema(runner)}.idx_nfse_invoices_access_key`,
    );
  }
}
