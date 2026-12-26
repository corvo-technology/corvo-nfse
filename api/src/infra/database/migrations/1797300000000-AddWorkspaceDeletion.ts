import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Deleting a workspace or an account, with a grace period.
 *
 * - `tenants` and `auth_users` record the request and its deadline.
 * - `retained_payments` keeps the money received after a workspace is gone, with no customer data.
 * - `deletion_notices` sends each e-mail once; the address is erased as soon as it is queued.
 * - A trigger refuses any new fiscal document or assistant connection in a workspace being deleted,
 *   whatever the path
 *   (request, schedule, import or sales platform). Documents already created are not touched.
 */
export class AddWorkspaceDeletion1797300000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`ALTER TABLE ${s}.tenants
      ADD COLUMN deletion_requested_at timestamptz,
      ADD COLUMN deletion_scheduled_at timestamptz,
      ADD COLUMN deletion_requested_by uuid,
      ADD COLUMN deletion_scope varchar(10),
      ADD COLUMN deletion_started_at timestamptz,
      ADD CONSTRAINT ck_tenants_deletion_scope CHECK (deletion_scope IN ('workspace', 'account'))`);
    await runner.query(`ALTER TABLE ${s}.auth_users
      ADD COLUMN deletion_requested_at timestamptz,
      ADD COLUMN deletion_scheduled_at timestamptz`);

    await runner.query(`CREATE TABLE ${s}.retained_payments (
      id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL,
      provider varchar(20) NOT NULL,
      provider_ref varchar(255) NOT NULL,
      kind varchar(20) NOT NULL,
      plan_slug varchar(50),
      cycle varchar(10),
      units integer,
      amount_cents integer NOT NULL,
      paid_cents integer,
      refunded_cents integer NOT NULL DEFAULT 0,
      status varchar(20) NOT NULL,
      paid_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL
    )`);
    const system = "current_setting('app.system_context', true) = 'on'";
    const owner =
      "tenant_id::text = current_setting('app.current_tenant_id', true)";
    await runner.query(
      `ALTER TABLE ${s}.retained_payments ENABLE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `ALTER TABLE ${s}.retained_payments FORCE ROW LEVEL SECURITY`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${s}.retained_payments USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );

    await runner.query(`CREATE TABLE ${s}.deletion_notices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      dedupe_key varchar(120) NOT NULL,
      subject_id uuid NOT NULL,
      kind varchar(20) NOT NULL,
      target varchar(10) NOT NULL,
      email varchar(320),
      workspace_name varchar(60),
      scheduled_at timestamptz NOT NULL,
      sent_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_deletion_notices_key UNIQUE (dedupe_key),
      CONSTRAINT ck_deletion_notices_kind CHECK (kind IN ('requested', 'reminder', 'completed')),
      CONSTRAINT ck_deletion_notices_target CHECK (target IN ('workspace', 'account'))
    )`);

    await runner.query(`CREATE FUNCTION ${s}.refuse_document_of_deleted_workspace()
      RETURNS trigger AS $fn$
      DECLARE pending timestamptz;
      BEGIN
        -- FOR SHARE: waits for a deletion request being committed, so none slips in beside it.
        SELECT deletion_scheduled_at INTO pending FROM ${s}.tenants WHERE id = NEW.tenant_id FOR SHARE;
        IF pending IS NOT NULL THEN
          RAISE EXCEPTION 'workspace_pending_deletion' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $fn$ LANGUAGE plpgsql`);
    for (const table of ['nfse_invoices', 'nfe_documents'])
      await runner.query(
        `CREATE TRIGGER trg_${table}_workspace_deletion BEFORE INSERT ON ${s}.${table} FOR EACH ROW EXECUTE FUNCTION ${s}.refuse_document_of_deleted_workspace()`,
      );
    // Nor a new or reopened assistant connection: consent may pick a workspace other than the one open.
    await runner.query(
      `CREATE TRIGGER trg_mcp_connections_workspace_deletion BEFORE INSERT OR UPDATE OF revoked_at ON ${s}.mcp_connections FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION ${s}.refuse_document_of_deleted_workspace()`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    for (const table of ['nfse_invoices', 'nfe_documents', 'mcp_connections'])
      await runner.query(
        `DROP TRIGGER IF EXISTS trg_${table}_workspace_deletion ON ${s}.${table}`,
      );
    await runner.query(
      `DROP FUNCTION IF EXISTS ${s}.refuse_document_of_deleted_workspace()`,
    );
    await runner.query(`DROP TABLE IF EXISTS ${s}.deletion_notices`);
    await runner.query(`DROP TABLE IF EXISTS ${s}.retained_payments`);
    await runner.query(`ALTER TABLE ${s}.auth_users
      DROP COLUMN deletion_requested_at,
      DROP COLUMN deletion_scheduled_at`);
    await runner.query(`ALTER TABLE ${s}.tenants
      DROP CONSTRAINT IF EXISTS ck_tenants_deletion_scope,
      DROP COLUMN deletion_requested_at,
      DROP COLUMN deletion_scheduled_at,
      DROP COLUMN deletion_requested_by,
      DROP COLUMN deletion_scope,
      DROP COLUMN deletion_started_at`);
  }
}
