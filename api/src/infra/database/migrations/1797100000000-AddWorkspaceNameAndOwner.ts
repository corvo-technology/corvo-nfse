import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A person can own several workspaces: each one gets a name and an owner. The first workspace of a
 * person has their user id as its id, so that is who owns the existing ones.
 *
 * The extra SELECT policy lets the account list the names of its own workspaces. It only applies
 * while no tenant is in scope: inside a workspace, `tenants` still shows that workspace alone.
 */
export class AddWorkspaceNameAndOwner1797100000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`ALTER TABLE ${s}.tenants
      ADD COLUMN IF NOT EXISTS name character varying(60),
      ADD COLUMN IF NOT EXISTS owner_user_id uuid,
      ADD COLUMN IF NOT EXISTS creation_key character varying(64)`);
    // FORCE ROW LEVEL SECURITY also binds the migration role: run the backfill as system.
    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);
    await runner.query(`UPDATE ${s}.tenants t SET owner_user_id = u.id
      FROM ${s}.auth_users u WHERE u.id = t.id AND t.owner_user_id IS NULL`);
    await runner.query(`SELECT set_config('app.system_context', 'off', false)`);
    await runner.query(
      `ALTER TABLE ${s}.tenants ADD CONSTRAINT fk_tenants_owner FOREIGN KEY (owner_user_id) REFERENCES ${s}.auth_users(id) ON DELETE SET NULL`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX idx_tenants_owner_creation_key ON ${s}.tenants (owner_user_id, creation_key)`,
    );
    // Asked before a note returned by the government is accepted, across workspaces.
    await runner.query(
      `CREATE INDEX idx_nfse_invoices_access_key ON ${s}.nfse_invoices (access_key) WHERE access_key IS NOT NULL`,
    );
    await runner.query(
      `CREATE POLICY account_workspace_read_policy ON ${s}.tenants FOR SELECT USING (
        coalesce(current_setting('app.current_tenant_id', true), '') = ''
        AND EXISTS (SELECT 1 FROM ${s}.tenant_memberships m WHERE m.tenant_id = tenants.id AND m.auth_user_id::text = current_setting('app.current_auth_user_id', true) AND m.is_active)
      )`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `DROP POLICY IF EXISTS account_workspace_read_policy ON ${s}.tenants`,
    );
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfse_invoices_access_key`,
    );
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_tenants_owner_creation_key`,
    );
    await runner.query(
      `ALTER TABLE ${s}.tenants DROP CONSTRAINT IF EXISTS fk_tenants_owner`,
    );
    await runner.query(`ALTER TABLE ${s}.tenants
      DROP COLUMN IF EXISTS creation_key,
      DROP COLUMN IF EXISTS owner_user_id,
      DROP COLUMN IF EXISTS name`);
  }
}
