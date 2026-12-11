import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '@/infra/database/testing/restricted-runtime-database';
import { CompanyOrmEntity } from '@/modules/company/infra/company.orm-entity';
import { TypeOrmCompanyRepository } from '@/modules/company/infra/typeorm-company.repository';
import { WeeklyStatsRepository } from '@/modules/lifecycle-emails/infra/weekly-stats.repository';
import { TypeOrmPortalSyncRepository } from '@/modules/portal-sync/infra/typeorm-portal-sync.repository';
import { CertificateOrmEntity } from './certificate.orm-entity';
import { TypeOrmCertificateRepository } from './typeorm-certificate.repository';

const url = localTestDatabaseUrl();
const describePostgres = url ? describe : describe.skip;

/**
 * Every place that used to find a company's certificate by `certificates.company_id` must follow
 * the company's pointer, or a company on an office (proxy) certificate silently disappears.
 */
describePostgres('readers of a company on an office certificate', () => {
  let db: RestrictedRuntimeDatabase;
  const tenant = randomUUID();
  const company = randomUUID();
  const ownCompany = randomUUID();
  const proxy = randomUUID();

  const certificate = (id: string, companyId: string | null, until: string) =>
    db.admin.query(
      `INSERT INTO ${db.table('nfse_certificates')} (id, company_id, tenant_id, environment, purpose, holder_kind, serial_number, issuer, subject, fingerprint, valid_from, valid_until, status, encrypted_blob, encrypted_dek, dek_iv)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'live', $4, 'unknown', '01', 'CN=AC', 'CN=X', $1::uuid::text, now() - interval '400 days', now() + $5::interval, 'active', '\\x00', '\\x00', '\\x00')`,
      [id, companyId, tenant, companyId ? 'company' : 'proxy', until],
    );
  const point = (companyId: string, certificateId: string | null) =>
    db.admin.query(
      `UPDATE ${db.table('nfse_companies')} SET certificate_id = $2, status = 'pending_setup' WHERE id = $1`,
      [companyId, certificateId],
    );
  const statusOf = async (id: string) =>
    (
      await db.admin.query<Array<{ status: string }>>(
        `SELECT status FROM ${db.table('nfse_companies')} WHERE id = $1`,
        [id],
      )
    )[0].status;

  const companies = () =>
    new TypeOrmCompanyRepository(db.runtime.getRepository(CompanyOrmEntity));
  const certificates = () =>
    new TypeOrmCertificateRepository(
      db.runtime.getRepository(CertificateOrmEntity),
    );

  beforeAll(async () => {
    db = await createRestrictedRuntimeDatabase(url!, 'cert_readers');
    await db.admin.query(
      `INSERT INTO ${db.table('tenants')} (id) VALUES ($1)`,
      [tenant],
    );
    for (const [id, name, taxId] of [
      [company, 'Por procuracao', '11111111000191'],
      [ownCompany, 'Com certificado proprio', '22222222000191'],
    ])
      await db.admin.query(
        `INSERT INTO ${db.table('nfse_companies')} (id, tenant_id, legal_name, tax_id, environment) VALUES ($1, $2, $3, $4, 'live')`,
        [id, tenant, name, taxId],
      );
  }, 180000);

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    await db.admin.query(
      `UPDATE ${db.table('nfse_companies')} SET certificate_id = NULL`,
    );
    await db.admin.query(`DELETE FROM ${db.table('nfse_certificates')}`);
  });

  it('batchRecomputeStatus: ready while the proxy certificate is valid, pending_setup after it expires, and the own-certificate company still works', async () => {
    const own = randomUUID();
    await certificate(proxy, null, '30 days');
    await certificate(own, ownCompany, '30 days');
    await point(company, proxy);
    await point(ownCompany, own);
    await runWithTenant(tenant, () =>
      companies().batchRecomputeStatus([company, ownCompany], tenant),
    );
    expect(await statusOf(company)).toBe('ready');
    expect(await statusOf(ownCompany)).toBe('ready');
    await db.admin.query(
      `UPDATE ${db.table('nfse_certificates')} SET valid_until = now() - interval '1 day' WHERE id = $1`,
      [proxy],
    );
    await runWithTenant(tenant, () =>
      companies().batchRecomputeStatus([company, ownCompany], tenant),
    );
    expect(await statusOf(company)).toBe('pending_setup');
    expect(await statusOf(ownCompany)).toBe('ready');
  });

  it('batchRecomputeStatus: a company with only revoked old certificates and no pointer is pending_setup', async () => {
    await certificate(randomUUID(), ownCompany, '30 days');
    await db.admin.query(
      `UPDATE ${db.table('nfse_certificates')} SET status = 'revoked'`,
    );
    await db.admin.query(
      `UPDATE ${db.table('nfse_companies')} SET status = 'ready' WHERE id = $1`,
      [ownCompany],
    );
    await runWithTenant(tenant, () =>
      companies().batchRecomputeStatus([ownCompany], tenant),
    );
    expect(await statusOf(ownCompany)).toBe('pending_setup');
  });

  it('tenant work discovery: certificate-expiry finds the tenant of an expired proxy certificate', async () => {
    await certificate(proxy, null, '-1 day');
    await point(company, proxy);
    const found = await new TenantWorkDiscovery(db.runtime).discover(
      'certificate-expiry',
      '00000000-0000-0000-0000-000000000000',
    );
    expect(found).toContain(tenant);
  });

  it('tenant work discovery: portal-sync finds the tenant of a company on a valid proxy certificate, and not after it expires', async () => {
    const discovery = new TenantWorkDiscovery(db.runtime);
    const zero = '00000000-0000-0000-0000-000000000000';
    await certificate(proxy, null, '30 days');
    expect(await discovery.discover('portal-sync', zero)).not.toContain(tenant);
    await point(company, proxy);
    expect(await discovery.discover('portal-sync', zero)).toContain(tenant);
    await db.admin.query(
      `UPDATE ${db.table('nfse_certificates')} SET valid_until = now() - interval '1 day'`,
    );
    expect(await discovery.discover('portal-sync', zero)).not.toContain(tenant);
  });

  it('portal-sync listTargets includes a company on a proxy certificate', async () => {
    await certificate(proxy, null, '30 days');
    await point(company, proxy);
    const repo = new TypeOrmPortalSyncRepository(db.runtime);
    expect(await repo.listTargets(tenant)).toEqual([
      { companyId: company, environment: 'live' },
    ]);
  });

  it('expireExpiredCertificates expires the proxy certificate and returns the companies pointing to it', async () => {
    await certificate(proxy, null, '-1 day');
    await point(company, proxy);
    const own = randomUUID();
    await certificate(own, ownCompany, '-1 day');
    await point(ownCompany, own);
    const affected = await runWithTenant(tenant, () =>
      certificates().expireExpiredCertificates(tenant),
    );
    expect(affected.sort()).toEqual([company, ownCompany].sort());
    const [{ status }] = await db.admin.query<Array<{ status: string }>>(
      `SELECT status FROM ${db.table('nfse_certificates')} WHERE id = $1`,
      [proxy],
    );
    expect(status).toBe('expired');
  });

  it('findExpiringSoon gives one item per certificate, with the live companies that point to it', async () => {
    await certificate(proxy, null, '10 days');
    await point(company, proxy);
    await point(ownCompany, proxy);
    const rows = await runWithTenant(tenant, () =>
      certificates().findExpiringSoon(tenant, 30),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ certificateId: proxy, purpose: 'proxy' });
    expect(rows[0].companies.map((c) => c.id).sort()).toEqual(
      [company, ownCompany].sort(),
    );
    expect(rows[0].companies.map((c) => c.name).sort()).toEqual([
      'Com certificado proprio',
      'Por procuracao',
    ]);
  });

  it('findExpiringSoon leaves out a certificate no company points to', async () => {
    await certificate(proxy, null, '10 days');
    expect(
      await runWithTenant(tenant, () =>
        certificates().findExpiringSoon(tenant, 30),
      ),
    ).toEqual([]);
  });

  it('expireAndListAffected groups the companies by expired certificate', async () => {
    await certificate(proxy, null, '-1 day');
    await point(company, proxy);
    await point(ownCompany, proxy);
    const rows = await runWithTenant(tenant, () =>
      certificates().expireAndListAffected(tenant),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].certificateId).toBe(proxy);
    expect(rows[0].companies).toHaveLength(2);
    expect(rows[0].allCompanyIds.sort()).toEqual([company, ownCompany].sort());
  });

  it('findAffectedByCompany finds the certificate a company points to, expired or not', async () => {
    await certificate(proxy, null, '-1 day');
    await point(company, proxy);
    await point(ownCompany, proxy);
    const found = await runWithTenant(tenant, () =>
      certificates().findAffectedByCompany(tenant, company),
    );
    expect(found?.certificateId).toBe(proxy);
    expect(found?.companies).toHaveLength(2);
    await point(company, null);
    expect(
      await runWithTenant(tenant, () =>
        certificates().findAffectedByCompany(tenant, company),
      ),
    ).toBeNull();
  });

  it('weekly stats lists a company on an expiring proxy certificate', async () => {
    await certificate(proxy, null, '10 days');
    await point(company, proxy);
    const stats = new WeeklyStatsRepository(
      new TypeOrmRepositoryHelper(db.runtime, new TypeOrmTransactionContext()),
    );
    const rows = await stats.expiringCertificates(
      tenant,
      new Date(Date.now() + 30 * 86_400_000),
    );
    expect(rows.map((row) => row.companyId)).toEqual([company]);
  });
});
