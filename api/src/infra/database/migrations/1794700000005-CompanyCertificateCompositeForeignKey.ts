import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Defense in depth for the office mode: the database itself refuses a company that points to a
 * certificate of another tenant or environment, whatever the application does. The pointer
 * `nfse_companies.certificate_id` already has a foreign key on the certificate id alone; this adds
 * the composite one `(certificate_id, tenant_id, environment) -> nfse_certificates (id, tenant_id,
 * environment)`, backed by a unique constraint on those three columns of the certificate.
 *
 * The foreign key is created NOT VALID and validated afterwards (a brief lock, then a scan that
 * lets writes through). When the certificate row is deleted the pointer alone is cleared
 * (`SET NULL (certificate_id)`, PostgreSQL 15+), never the tenant or the environment.
 *
 * Before validating, a pointer that already crosses tenants or environments (it should not exist)
 * is cleared, with `app.system_context` on so the row policy sees every tenant: leaving it would
 * make the validation, and so the deploy, fail. `down` only drops the two constraints.
 */
export class CompanyCertificateCompositeForeignKey1794700000005 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const certs = `${s}.nfse_certificates`;
    const companies = `${s}.nfse_companies`;
    await runner.query(
      `ALTER TABLE ${certs} DROP CONSTRAINT IF EXISTS uq_nfse_certificates_id_tenant_env`,
    );
    await runner.query(
      `ALTER TABLE ${certs} ADD CONSTRAINT uq_nfse_certificates_id_tenant_env UNIQUE (id, tenant_id, environment)`,
    );
    await runner.query(
      `ALTER TABLE ${companies} DROP CONSTRAINT IF EXISTS fk_nfse_companies_certificate_scope`,
    );
    await runner.query(
      `ALTER TABLE ${companies} ADD CONSTRAINT fk_nfse_companies_certificate_scope FOREIGN KEY (certificate_id, tenant_id, environment) REFERENCES ${certs} (id, tenant_id, environment) ON DELETE SET NULL (certificate_id) NOT VALID`,
    );
    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);
    try {
      await runner.query(
        `UPDATE ${companies} c SET certificate_id = NULL
         WHERE c.certificate_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM ${certs} k WHERE k.id = c.certificate_id AND k.tenant_id = c.tenant_id AND k.environment = c.environment)`,
      );
    } finally {
      await runner.query(
        `SELECT set_config('app.system_context', 'off', false)`,
      );
    }
    await runner.query(
      `ALTER TABLE ${companies} VALIDATE CONSTRAINT fk_nfse_companies_certificate_scope`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    await runner.query(
      `ALTER TABLE ${s}.nfse_companies DROP CONSTRAINT IF EXISTS fk_nfse_companies_certificate_scope`,
    );
    await runner.query(
      `ALTER TABLE ${s}.nfse_certificates DROP CONSTRAINT IF EXISTS uq_nfse_certificates_id_tenant_env`,
    );
  }
}
