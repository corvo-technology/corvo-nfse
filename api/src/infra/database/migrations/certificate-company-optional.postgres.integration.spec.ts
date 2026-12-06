import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CertificateCompanyOptionalAndTenantRls1794700000001 } from './1794700000001-CertificateCompanyOptionalAndTenantRls';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '../testing/restricted-runtime-database';

const url = localTestDatabaseUrl();
const describePostgres = url ? describe : describe.skip;

describePostgres('certificate without a company and tenant RLS', () => {
  let db: RestrictedRuntimeDatabase;
  const migration = new CertificateCompanyOptionalAndTenantRls1794700000001();
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const companyA = randomUUID();
  const companyB = randomUUID();
  const proxyA = randomUUID();
  const proxyB = randomUUID();
  const ownA = randomUUID();

  const insertCert = (
    id: string,
    tenantId: string,
    companyId: string | null,
    purpose: string,
  ) =>
    db.admin.query(
      `INSERT INTO ${db.table('nfse_certificates')} (id, company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'live', $4, 'unknown', '01', 'CN=AC', 'CN=X', $1::uuid::text, now(), now() + interval '1 year', 'active', '\\x00', '\\x00', '\\x00')`,
      [id, companyId, tenantId, purpose],
    );
  const visibleTo = (tenantId: string) =>
    runWithTenant(tenantId, async () =>
      (
        await db.runtime.query<Array<{ id: string }>>(
          `SELECT id FROM ${db.table('nfse_certificates')} ORDER BY id`,
        )
      )
        .map((row) => row.id)
        .sort(),
    );
  const runMigration = async (direction: 'up' | 'down') => {
    const runner = db.admin.createQueryRunner();
    try {
      await migration[direction](runner);
    } finally {
      await runner.release();
    }
  };

  beforeAll(async () => {
    db = await createRestrictedRuntimeDatabase(url!, 'cert_optional');
    await db.admin.query(
      `INSERT INTO ${db.table('tenants')} (id) VALUES ($1), ($2)`,
      [tenantA, tenantB],
    );
    for (const [company, tenant] of [
      [companyA, tenantA],
      [companyB, tenantB],
    ])
      await db.admin.query(
        `INSERT INTO ${db.table('nfse_companies')} (id, tenant_id, legal_name, tax_id, environment) VALUES ($1, $2, 'Empresa Teste', $3, 'live')`,
        [company, tenant, company.replaceAll(/\D/g, '').slice(0, 14)],
      );
    await insertCert(ownA, tenantA, companyA, 'company');
    await insertCert(proxyA, tenantA, null, 'proxy');
    await insertCert(proxyB, tenantB, null, 'proxy');
  }, 180000);

  afterAll(async () => {
    await db?.close();
  });

  it('accepts a proxy certificate without a company and rejects a company certificate without one', async () => {
    await expect(
      insertCert(randomUUID(), tenantA, null, 'company'),
    ).rejects.toThrow(/ck_nfse_certificates_scope/);
  });

  it('a tenant sees its own certificates, with or without a company, and never another tenant one', async () => {
    expect(await visibleTo(tenantA)).toEqual([ownA, proxyA].sort());
    expect(await visibleTo(tenantB)).toEqual([proxyB]);
  });

  it('a tenant cannot write a certificate for another tenant', async () => {
    await expect(
      runWithTenant(tenantA, () =>
        db.runtime.query(
          `INSERT INTO ${db.table('nfse_certificates')} (company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, encrypted_blob, encrypted_dek, dek_iv)
           VALUES (NULL, $1, 'live', 'proxy', 'unknown', '01', 'CN=AC', 'CN=X', 'x', now(), now() + interval '1 year', '\\x00', '\\x00', '\\x00')`,
          [tenantB],
        ),
      ),
    ).rejects.toMatchObject({ driverError: { code: '42501' } });
    await expect(
      runWithTenant(tenantA, async () => {
        const updated = await db.runtime.query<[unknown, number]>(
          `UPDATE ${db.table('nfse_certificates')} SET status = 'revoked' WHERE id = $1`,
          [proxyB],
        );
        return updated[1];
      }),
    ).resolves.toBe(0);
  });

  it('sees nothing without a tenant context', async () => {
    expect(
      await db.runtime.query(`SELECT id FROM ${db.table('nfse_certificates')}`),
    ).toEqual([]);
  });

  it('down refuses while a proxy certificate exists and changes nothing', async () => {
    await expect(runMigration('down')).rejects.toThrow(
      /refusing to roll back: proxy certificates exist/,
    );
    expect(await visibleTo(tenantA)).toEqual([ownA, proxyA].sort());
    await expect(
      insertCert(randomUUID(), tenantA, null, 'proxy'),
    ).resolves.toBeDefined();
  });

  it('down works once the proxy certificates are gone, and the old policy (through the company) applies again', async () => {
    await db.admin.query(
      `DELETE FROM ${db.table('nfse_certificates')} WHERE company_id IS NULL`,
    );
    await runMigration('down');
    expect(await visibleTo(tenantA)).toEqual([ownA]);
    expect(await visibleTo(tenantB)).toEqual([]);
    await expect(
      insertCert(randomUUID(), tenantA, null, 'proxy'),
    ).rejects.toThrow(/null value|not-null/);
    await runMigration('up');
    await expect(
      insertCert(randomUUID(), tenantA, null, 'proxy'),
    ).resolves.toBeDefined();
  });
});
