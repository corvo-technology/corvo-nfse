import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A proxy (office) certificate belongs to the tenant, not to one company, so `company_id` becomes
 * optional for it. A company certificate still needs its company (CHECK). The row policy follows:
 * it used to reach the tenant through the parent company, which a certificate without one cannot do,
 * so it now compares the certificate's own `tenant_id`, like the other tenant tables.
 * `down` refuses while any proxy certificate (or any row without a company) exists: dropping them
 * silently would lose the office's certificate.
 */
export class CertificateCompanyOptionalAndTenantRls1794700000001 implements MigrationInterface {
  private schema(runner: QueryRunner): string {
    const options = runner.connection.options;
    return runner.connection.driver.escape(
      'schema' in options ? (options.schema ?? 'corvo') : 'corvo',
    );
  }

  private async replacePolicy(
    runner: QueryRunner,
    owner: string,
  ): Promise<void> {
    const certs = `${this.schema(runner)}.nfse_certificates`;
    const system = "current_setting('app.system_context', true) = 'on'";
    await runner.query(
      `DROP POLICY IF EXISTS tenant_isolation_policy ON ${certs}`,
    );
    await runner.query(
      `CREATE POLICY tenant_isolation_policy ON ${certs} USING (${owner} OR ${system}) WITH CHECK (${owner} OR ${system})`,
    );
  }

  async up(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const certs = `${s}.nfse_certificates`;
    await runner.query(
      `ALTER TABLE ${certs} ALTER COLUMN company_id DROP NOT NULL`,
    );
    await runner.query(
      `ALTER TABLE ${certs} ADD CONSTRAINT ck_nfse_certificates_scope CHECK (purpose = 'proxy' OR company_id IS NOT NULL)`,
    );
    await this.replacePolicy(
      runner,
      `tenant_id::text = current_setting('app.current_tenant_id', true)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const certs = `${s}.nfse_certificates`;
    // The check must see every row, whichever tenant it belongs to.
    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);
    const [{ total }] = (await runner.query(
      `SELECT count(*)::int AS total FROM ${certs} WHERE purpose = 'proxy' OR company_id IS NULL`,
    )) as Array<{ total: number }>;
    await runner.query(`SELECT set_config('app.system_context', 'off', false)`);
    if (total > 0)
      throw new Error('refusing to roll back: proxy certificates exist');
    await runner.query(
      `ALTER TABLE ${certs} DROP CONSTRAINT IF EXISTS ck_nfse_certificates_scope`,
    );
    await runner.query(
      `ALTER TABLE ${certs} ALTER COLUMN company_id SET NOT NULL`,
    );
    await this.replacePolicy(
      runner,
      `EXISTS (SELECT 1 FROM ${s}."nfse_companies" owner WHERE owner.id = "nfse_certificates"."company_id" AND owner.tenant_id::text = current_setting('app.current_tenant_id', true))`,
    );
  }
}
