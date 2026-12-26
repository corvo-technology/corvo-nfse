import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The caller's own reference of a workspace (unique per payer) and, on a webhook delivery copied to
 * a payer, the workspace the event happened in.
 *
 * Additive: the previous API version keeps running while this one is deployed.
 */
export class AddWorkspaceExternalIdAndDeliveryWorkspace1797600000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.tenants ADD COLUMN external_id character varying(100)`,
    );
    await runner.query(
      `CREATE UNIQUE INDEX idx_tenants_billing_external_id ON ${s}.tenants (billing_tenant_id, external_id) WHERE external_id IS NOT NULL`,
    );
    // The cascade erases the copies held by the payer along with the workspace.
    await runner.query(`ALTER TABLE ${s}.webhook_deliveries
      ADD COLUMN workspace_id uuid,
      ADD CONSTRAINT fk_webhook_deliveries_workspace FOREIGN KEY (workspace_id) REFERENCES ${s}.tenants(id) ON DELETE CASCADE`);
    await runner.query(
      `CREATE INDEX idx_webhook_deliveries_workspace ON ${s}.webhook_deliveries (workspace_id) WHERE workspace_id IS NOT NULL`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(`DROP INDEX ${s}.idx_webhook_deliveries_workspace`);
    await runner.query(`ALTER TABLE ${s}.webhook_deliveries
      DROP CONSTRAINT fk_webhook_deliveries_workspace,
      DROP COLUMN workspace_id`);
    await runner.query(`DROP INDEX ${s}.idx_tenants_billing_external_id`);
    await runner.query(`ALTER TABLE ${s}.tenants DROP COLUMN external_id`);
  }
}
