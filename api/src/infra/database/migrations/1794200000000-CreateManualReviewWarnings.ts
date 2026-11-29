import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which warnings about notes stuck in manual review were already sent. One row per note, warning
 * stage (1: still there after a few days, 2: close to the sweep's age limit) and the time the note
 * entered review: the unique key keeps a second worker, a retry or a re-run from warning twice.
 */
export class CreateManualReviewWarnings1794200000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.manual_review_warnings (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES ${s}.tenants(id) ON DELETE CASCADE,
      document_type varchar(4) NOT NULL,
      document_id uuid NOT NULL,
      stage smallint NOT NULL,
      entered_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT ck_manual_review_warnings_type CHECK (document_type IN ('nfse', 'nfe', 'nfce')),
      CONSTRAINT ck_manual_review_warnings_stage CHECK (stage IN (1, 2))
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_manual_review_warnings_document_stage ON ${s}.manual_review_warnings (document_id, stage, entered_at)`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_manual_review_warnings_tenant ON ${s}.manual_review_warnings (tenant_id)`,
    );
    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    await runner.query(
      `ALTER TABLE ${s}.manual_review_warnings ENABLE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `ALTER TABLE ${s}.manual_review_warnings FORCE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${s}.manual_review_warnings`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${s}.manual_review_warnings USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `DROP TABLE IF EXISTS ${this.schema(runner)}.manual_review_warnings`,
    );
  }
}
