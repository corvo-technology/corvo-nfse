import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Office mode switch and default DPS series per tenant. Existing tenants stay in mode 1
 * (`proxy_mode = false`, no explicit series).
 */
export class AddTenantProxyMode1794700000000 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings ADD COLUMN IF NOT EXISTS proxy_mode boolean NOT NULL DEFAULT false`,
    );
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings ADD COLUMN IF NOT EXISTS default_dps_series varchar(5) NULL`,
    );
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings DROP CONSTRAINT IF EXISTS ck_tenant_settings_default_dps_series`,
    );
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings ADD CONSTRAINT ck_tenant_settings_default_dps_series CHECK (default_dps_series IS NULL OR default_dps_series ~ '^([0-9]{1,4}|[0-8][0-9]{4})$')`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings DROP CONSTRAINT IF EXISTS ck_tenant_settings_default_dps_series`,
    );
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings DROP COLUMN IF EXISTS default_dps_series`,
    );
    await runner.query(
      `ALTER TABLE ${s}.tenant_settings DROP COLUMN IF EXISTS proxy_mode`,
    );
  }
}
