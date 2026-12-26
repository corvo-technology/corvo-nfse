import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A workspace may spend the notes of another workspace's plan (the payer). Only the note count is
 * shared: every other row stays isolated by row-level security.
 *
 * Additive: the previous API version keeps running while this one is deployed. A shared workspace
 * sits on the free plan, which includes no notes, so an older instance cannot issue for it.
 */
export class AddSharedWorkspacePlan1797500000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`ALTER TABLE ${s}.tenants
      ADD COLUMN billing_tenant_id uuid,
      ADD COLUMN monthly_note_limit integer,
      ADD CONSTRAINT fk_tenants_billing_tenant FOREIGN KEY (billing_tenant_id) REFERENCES ${s}.tenants(id) ON DELETE RESTRICT,
      ADD CONSTRAINT ck_tenants_billing_not_self CHECK (billing_tenant_id <> id),
      ADD CONSTRAINT ck_tenants_monthly_note_limit CHECK (monthly_note_limit > 0),
      ADD CONSTRAINT ck_tenants_limit_needs_payer CHECK (monthly_note_limit IS NULL OR billing_tenant_id IS NOT NULL)`);
    await runner.query(
      `CREATE INDEX idx_tenants_billing_tenant ON ${s}.tenants (billing_tenant_id) WHERE billing_tenant_id IS NOT NULL`,
    );
    // What paid a shared workspace's reservation. No foreign keys: they point into another
    // workspace, which may be erased on its own schedule.
    await runner.query(`ALTER TABLE ${s}.credit_transactions
      ADD COLUMN paid_by_tenant_id uuid,
      ADD COLUMN paid_period_id uuid,
      ADD COLUMN paid_transaction_id uuid`);
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`ALTER TABLE ${s}.credit_transactions
      DROP COLUMN paid_by_tenant_id,
      DROP COLUMN paid_period_id,
      DROP COLUMN paid_transaction_id`);
    await runner.query(`DROP INDEX ${s}.idx_tenants_billing_tenant`);
    await runner.query(`ALTER TABLE ${s}.tenants
      DROP CONSTRAINT ck_tenants_limit_needs_payer,
      DROP CONSTRAINT ck_tenants_monthly_note_limit,
      DROP CONSTRAINT ck_tenants_billing_not_self,
      DROP CONSTRAINT fk_tenants_billing_tenant,
      DROP COLUMN monthly_note_limit,
      DROP COLUMN billing_tenant_id`);
  }
}
