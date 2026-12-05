import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A certificate now belongs to a tenant and an environment (copied from its company), carries who
 * it was issued to, and the company points to the certificate it uses (`nfse_companies.certificate_id`).
 * Purely additive: `company_id` and the one-active-per-company index stay, and every existing
 * certificate is `purpose = 'company'`, so nothing changes for anyone. The row policy is untouched.
 * The migration checks its own backfill and throws (rolling the transaction back) on a mismatch.
 * Both tables are FORCE ROW LEVEL SECURITY, so the data steps run in system context; without it a
 * role that lacks BYPASSRLS would update (and count) zero rows.
 */
export class CertificateTenantScopeAndCompanyPointer1794500000000 implements MigrationInterface {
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

    await runner.query(`ALTER TABLE ${certs}
      ADD COLUMN IF NOT EXISTS tenant_id uuid,
      ADD COLUMN IF NOT EXISTS environment character varying(10),
      ADD COLUMN IF NOT EXISTS purpose character varying(10) NOT NULL DEFAULT 'company',
      ADD COLUMN IF NOT EXISTS holder_tax_id character varying(14),
      ADD COLUMN IF NOT EXISTS holder_kind character varying(10),
      ADD COLUMN IF NOT EXISTS holder_name character varying(255)`);
    await runner.query(
      `ALTER TABLE ${companies} ADD COLUMN IF NOT EXISTS certificate_id uuid`,
    );

    await runner.query(`SELECT set_config('app.system_context', 'on', false)`);

    // Tenant and environment come from the owning company, history (revoked, deleted) included.
    await runner.query(`UPDATE ${certs} k SET tenant_id = c.tenant_id, environment = c.environment
      FROM ${companies} c WHERE c.id = k.company_id AND (k.tenant_id IS NULL OR k.environment IS NULL)`);
    // Holder: only a CNPJ in the CN ("NAME:CNPJ") can be read from the stored subject text.
    await runner.query(`UPDATE ${certs} SET
        holder_tax_id = substring(upper(subject) from 'CN=[^,]*:([0-9A-Z]{12}[0-9]{2})(,|$)'),
        holder_name = NULLIF(btrim(substring(subject from 'CN=([^,:]*)')), '')
      WHERE holder_kind IS NULL`);
    await runner.query(
      `UPDATE ${certs} SET holder_kind = CASE WHEN holder_tax_id IS NULL THEN 'unknown' ELSE 'cnpj' END WHERE holder_kind IS NULL`,
    );
    // The company points to its active, non-deleted certificate (the current index allows at most one).
    await runner.query(`UPDATE ${companies} c SET certificate_id = k.id
      FROM ${certs} k WHERE k.company_id = c.id AND k.status = 'active' AND k.deleted_at IS NULL`);

    await runner.query(`ALTER TABLE ${certs}
      ALTER COLUMN tenant_id SET NOT NULL,
      ALTER COLUMN environment SET NOT NULL,
      ALTER COLUMN holder_kind SET NOT NULL`);

    const [{ expected, pointed }] = (await runner.query(`SELECT
        (SELECT count(DISTINCT k.company_id) FROM ${certs} k JOIN ${companies} c ON c.id = k.company_id
          WHERE k.status = 'active' AND k.deleted_at IS NULL AND c.deleted_at IS NULL)::int AS expected,
        (SELECT count(*) FROM ${companies} WHERE certificate_id IS NOT NULL AND deleted_at IS NULL)::int AS pointed`)) as Array<{
      expected: number;
      pointed: number;
    }>;
    if (expected !== pointed)
      throw new Error(
        `certificate backfill mismatch: ${expected} companies with an active certificate, ${pointed} pointing to one`,
      );

    await runner.query(`SELECT set_config('app.system_context', 'off', false)`);

    await runner.query(
      `ALTER TABLE ${certs} ADD CONSTRAINT ck_nfse_certificates_environment CHECK ("environment" IN ('test', 'live'))`,
    );
    await runner.query(
      `ALTER TABLE ${certs} ADD CONSTRAINT ck_nfse_certificates_purpose CHECK ("purpose" IN ('company', 'proxy'))`,
    );
    await runner.query(
      `ALTER TABLE ${certs} ADD CONSTRAINT ck_nfse_certificates_holder_kind CHECK ("holder_kind" IN ('cpf', 'cnpj', 'unknown'))`,
    );
    await runner.query(
      `ALTER TABLE ${certs} ADD CONSTRAINT fk_nfse_certificates_tenant FOREIGN KEY (tenant_id) REFERENCES ${s}.tenants(id) ON DELETE CASCADE`,
    );
    await runner.query(
      `CREATE INDEX idx_nfse_certificates_tenant_env_status ON ${certs} (tenant_id, environment, status)`,
    );
    // Only proxy certificates are unique per tenant: an e-CPF file may already serve several companies.
    await runner.query(
      `CREATE UNIQUE INDEX idx_nfse_certificates_tenant_proxy_fingerprint ON ${certs} (tenant_id, environment, fingerprint) WHERE deleted_at IS NULL AND purpose = 'proxy'`,
    );
    await runner.query(
      `ALTER TABLE ${companies} ADD CONSTRAINT fk_nfse_companies_certificate FOREIGN KEY (certificate_id) REFERENCES ${certs}(id) ON DELETE SET NULL`,
    );
    await runner.query(
      `CREATE INDEX idx_nfse_companies_certificate ON ${companies} (certificate_id)`,
    );
  }

  async down(runner: QueryRunner): Promise<void> {
    const s = this.schema(runner);
    const certs = `${s}.nfse_certificates`;
    const companies = `${s}.nfse_companies`;
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfse_companies_certificate`,
    );
    await runner.query(
      `ALTER TABLE ${companies} DROP CONSTRAINT IF EXISTS fk_nfse_companies_certificate`,
    );
    await runner.query(
      `ALTER TABLE ${companies} DROP COLUMN IF EXISTS certificate_id`,
    );
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfse_certificates_tenant_proxy_fingerprint`,
    );
    await runner.query(
      `DROP INDEX IF EXISTS ${s}.idx_nfse_certificates_tenant_env_status`,
    );
    await runner.query(
      `ALTER TABLE ${certs} DROP CONSTRAINT IF EXISTS fk_nfse_certificates_tenant, DROP CONSTRAINT IF EXISTS ck_nfse_certificates_holder_kind, DROP CONSTRAINT IF EXISTS ck_nfse_certificates_purpose, DROP CONSTRAINT IF EXISTS ck_nfse_certificates_environment`,
    );
    await runner.query(`ALTER TABLE ${certs}
      DROP COLUMN IF EXISTS holder_name,
      DROP COLUMN IF EXISTS holder_kind,
      DROP COLUMN IF EXISTS holder_tax_id,
      DROP COLUMN IF EXISTS purpose,
      DROP COLUMN IF EXISTS environment,
      DROP COLUMN IF EXISTS tenant_id`);
  }
}
