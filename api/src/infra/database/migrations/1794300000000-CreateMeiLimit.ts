import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The yearly limit of a MEI.
 * - `nfse_companies.opening_date`: when the CNPJ opened, to size the limit of the first year.
 * - `mei_manual_revenue`: what the MEI typed as billed outside Corvo (sales without a note, notes of
 *   other systems), one row per company and year.
 * - `portal_issued_notes`: NFS-e the company issued outside Corvo, read from the national portal feed
 *   (value and emission date taken from the stored XML when the document is processed).
 * - `mei_limit_notices`: which "80%" and "100%" e-mails were sent, once per company, year and level.
 * The three tables follow the tenant isolation policy of the other tenant-owned tables.
 */
export class CreateMeiLimit1794300000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.nfse_companies ADD COLUMN IF NOT EXISTS opening_date date`,
    );

    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.mei_manual_revenue (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES ${s}.tenants(id) ON DELETE CASCADE,
      company_id uuid NOT NULL,
      year smallint NOT NULL,
      amount numeric(15,2) NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_mei_manual_revenue_company FOREIGN KEY (company_id, tenant_id) REFERENCES ${s}.nfse_companies(id, tenant_id) ON DELETE CASCADE,
      CONSTRAINT ck_mei_manual_revenue_amount CHECK (amount >= 0)
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_mei_manual_revenue_company_year ON ${s}.mei_manual_revenue (company_id, year)`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_mei_manual_revenue_tenant ON ${s}.mei_manual_revenue (tenant_id)`,
    );

    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.portal_issued_notes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES ${s}.tenants(id) ON DELETE CASCADE,
      company_id uuid NOT NULL,
      environment varchar(10) NOT NULL,
      access_key varchar(60) NOT NULL,
      issued_at timestamptz NOT NULL,
      amount numeric(15,2) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_portal_issued_notes_company FOREIGN KEY (company_id, tenant_id, environment) REFERENCES ${s}.nfse_companies(id, tenant_id, environment) ON DELETE CASCADE,
      CONSTRAINT ck_portal_issued_notes_environment CHECK (environment IN ('test','live'))
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_portal_issued_notes_key ON ${s}.portal_issued_notes (company_id, environment, access_key)`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_portal_issued_notes_issued ON ${s}.portal_issued_notes (company_id, environment, issued_at)`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_portal_issued_notes_tenant ON ${s}.portal_issued_notes (tenant_id)`,
    );

    await runner.query(`CREATE TABLE IF NOT EXISTS ${s}.mei_limit_notices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL REFERENCES ${s}.tenants(id) ON DELETE CASCADE,
      company_id uuid NOT NULL,
      year smallint NOT NULL,
      level smallint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT fk_mei_limit_notices_company FOREIGN KEY (company_id, tenant_id) REFERENCES ${s}.nfse_companies(id, tenant_id) ON DELETE CASCADE,
      CONSTRAINT ck_mei_limit_notices_level CHECK (level IN (80, 100))
    )`);
    await runner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_mei_limit_notices_company_year_level ON ${s}.mei_limit_notices (company_id, year, level)`,
    );
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_mei_limit_notices_tenant ON ${s}.mei_limit_notices (tenant_id)`,
    );

    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    for (const table of [
      'mei_manual_revenue',
      'portal_issued_notes',
      'mei_limit_notices',
    ]) {
      await runner.query(`ALTER TABLE ${s}.${table} ENABLE ROW LEVEL SECURITY`);
      await runner.query(`ALTER TABLE ${s}.${table} FORCE ROW LEVEL SECURITY`);
      await runner.query(
        `DROP POLICY IF EXISTS tenant_isolation_policy ON ${s}.${table}`,
      );
      await runner.query(
        `CREATE POLICY tenant_isolation_policy ON ${s}.${table} USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
      );
    }

    // The NFS-e documents the portal already handed out were skipped until now: processing them
    // again fills `portal_issued_notes` (the worker does it on its next read of each company).
    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);
    await runner.query(
      `UPDATE ${s}.portal_documents SET processed_at = NULL, attempts = 0, last_error = NULL WHERE document_type = 'NFSE'`,
    );
    await runner.query(`SELECT set_config('app.system_context', 'off', false)`);
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP TABLE IF EXISTS ${s}.mei_limit_notices`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.portal_issued_notes`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.mei_manual_revenue`);
    await runner.query(
      `ALTER TABLE ${s}.nfse_companies DROP COLUMN IF EXISTS opening_date`,
    );
  }
}
