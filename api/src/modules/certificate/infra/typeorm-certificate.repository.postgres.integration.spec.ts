import { randomUUID } from 'node:crypto';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  createRestrictedRuntimeDatabase,
  localTestDatabaseUrl,
  type RestrictedRuntimeDatabase,
} from '@/infra/database/testing/restricted-runtime-database';
import { Certificate, type ParsedP12 } from '../domain/certificate';
import { ProxyCertificateAlreadyExistsError } from '../domain/errors';
import { CertificateOrmEntity } from './certificate.orm-entity';
import { TypeOrmCertificateRepository } from './typeorm-certificate.repository';

const url = localTestDatabaseUrl();
const describePostgres = url ? describe : describe.skip;

const parsed = (fingerprint: string): ParsedP12 => ({
  taxId: null,
  holder: { taxId: '11222333000181', kind: 'cnpj', name: 'ESCRITORIO TESTE' },
  serialNumber: '01',
  issuer: 'CN=AC Teste',
  subject: 'CN=ESCRITORIO TESTE:11222333000181',
  fingerprint,
  validFrom: new Date(Date.now() - 86_400_000),
  validUntil: new Date(Date.now() + 365 * 86_400_000),
  p12Buffer: Buffer.from('p12'),
});
const blob = Buffer.from('x');

describePostgres('TypeOrmCertificateRepository (tenant scope)', () => {
  let db: RestrictedRuntimeDatabase;
  let repo: TypeOrmCertificateRepository;
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const companyA1 = randomUUID();
  const companyA2 = randomUUID();
  const companyATest = randomUUID();
  const companyB = randomUUID();

  const proxy = (tenant: string, env: 'live' | 'test', fp = randomUUID()) =>
    Certificate.createProxy(parsed(fp), blob, blob, blob, tenant, env);
  const own = (company: string, tenant: string, env: 'live' | 'test') =>
    Certificate.createFromP12(
      parsed(randomUUID()),
      blob,
      blob,
      blob,
      company,
      tenant,
      env,
    );

  beforeAll(async () => {
    db = await createRestrictedRuntimeDatabase(url!, 'cert_repo');
    repo = new TypeOrmCertificateRepository(
      db.runtime.getRepository(CertificateOrmEntity),
    );
    await db.admin.query(
      `INSERT INTO ${db.table('tenants')} (id) VALUES ($1), ($2)`,
      [tenantA, tenantB],
    );
    const insertCompany = (
      id: string,
      tenant: string,
      env: string,
      taxId: string,
    ) =>
      db.admin.query(
        `INSERT INTO ${db.table('nfse_companies')} (id, tenant_id, legal_name, tax_id, environment) VALUES ($1, $2, 'Empresa ' || $3::text, $3, $4)`,
        [id, tenant, taxId, env],
      );
    await insertCompany(companyA1, tenantA, 'live', '11111111000191');
    await insertCompany(companyA2, tenantA, 'live', '22222222000191');
    await insertCompany(companyATest, tenantA, 'test', '11111111000191');
    await insertCompany(companyB, tenantB, 'live', '33333333000191');
  }, 180000);

  afterAll(async () => {
    await db?.close();
  });

  const point = (company: string, certificateId: string | null) =>
    db.admin.query(
      `UPDATE ${db.table('nfse_companies')} SET certificate_id = $2 WHERE id = $1`,
      [company, certificateId],
    );

  it('saves and finds a proxy certificate without a company, but not from another tenant or environment', async () => {
    const cert = proxy(tenantA, 'live');
    await runWithTenant(tenantA, () => repo.save(cert, tenantA, 'live'));
    const found = await runWithTenant(tenantA, () =>
      repo.findById(cert.id, tenantA, 'live'),
    );
    expect(found?.companyId).toBeNull();
    expect(found?.purpose).toBe('proxy');
    expect(
      await runWithTenant(tenantA, () =>
        repo.findById(cert.id, tenantA, 'test'),
      ),
    ).toBeNull();
    expect(
      await runWithTenant(tenantB, () =>
        repo.findById(cert.id, tenantB, 'live'),
      ),
    ).toBeNull();
  });

  it('refuses to save a certificate that belongs to another tenant', async () => {
    await expect(
      runWithTenant(tenantA, () =>
        repo.save(proxy(tenantB, 'live'), tenantA, 'live'),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('a duplicate proxy file in the tenant fails with a domain error; another tenant may have the same file', async () => {
    const fp = randomUUID();
    await runWithTenant(tenantA, () =>
      repo.save(proxy(tenantA, 'live', fp), tenantA, 'live'),
    );
    await expect(
      runWithTenant(tenantA, () =>
        repo.save(proxy(tenantA, 'live', fp), tenantA, 'live'),
      ),
    ).rejects.toBeInstanceOf(ProxyCertificateAlreadyExistsError);
    await expect(
      runWithTenant(tenantB, () =>
        repo.save(proxy(tenantB, 'live', fp), tenantB, 'live'),
      ),
    ).resolves.toBeDefined();
    const found = await runWithTenant(tenantA, () =>
      repo.findByFingerprint(fp, tenantA, 'live', 'proxy'),
    );
    expect(found?.fingerprint).toBe(fp);
    expect(
      await runWithTenant(tenantA, () =>
        repo.findByFingerprint(fp, tenantA, 'live', 'company'),
      ),
    ).toBeNull();
  });

  it('updates an existing proxy certificate instead of inserting a second one', async () => {
    const cert = proxy(tenantA, 'live');
    await runWithTenant(tenantA, () => repo.save(cert, tenantA, 'live'));
    cert.markRevoked();
    await runWithTenant(tenantA, () => repo.save(cert, tenantA, 'live'));
    const found = await runWithTenant(tenantA, () =>
      repo.findById(cert.id, tenantA, 'live'),
    );
    expect(found?.status).toBe('revoked');
  });

  it('listForTenant pages only proxy certificates of the tenant and counts the companies using each', async () => {
    const cert = proxy(tenantA, 'live');
    await runWithTenant(tenantA, () => repo.save(cert, tenantA, 'live'));
    await point(companyA1, cert.id);
    await point(companyA2, cert.id);
    await runWithTenant(tenantA, () =>
      repo.save(own(companyA1, tenantA, 'live'), tenantA, 'live'),
    );
    const page = await runWithTenant(tenantA, () =>
      repo.listForTenant(tenantA, 'live', { purpose: 'proxy' }, { limit: 2 }),
    );
    expect(page.data.every((row) => row.certificate.purpose === 'proxy')).toBe(
      true,
    );
    expect(page.data).toHaveLength(2);
    expect(page.pagination.hasMore).toBe(true);
    const all = await runWithTenant(tenantA, () =>
      repo.listForTenant(tenantA, 'live', { purpose: 'proxy' }, { limit: 50 }),
    );
    expect(
      all.data.find((row) => row.certificate.id === cert.id),
    ).toMatchObject({ companiesCount: 2 });
    expect(
      await runWithTenant(tenantB, () =>
        repo.listForTenant(
          tenantB,
          'live',
          { purpose: 'proxy' },
          { limit: 50 },
        ),
      ),
    ).toMatchObject({ data: [expect.anything()] });
    expect(
      await runWithTenant(tenantA, () =>
        repo.countCompaniesUsing(cert.id, tenantA, 'live'),
      ),
    ).toBe(2);
    expect(
      (
        await runWithTenant(tenantA, () =>
          repo.listCompaniesUsing(cert.id, tenantA, 'live'),
        )
      ).map((c) => c.id),
    ).toEqual([companyA1, companyA2]);
    expect(
      await runWithTenant(tenantA, () =>
        repo.countCompaniesOnProxyCertificates(tenantA, 'live'),
      ),
    ).toBe(2);
    expect(
      await runWithTenant(tenantB, () =>
        repo.countCompaniesOnProxyCertificates(tenantB),
      ),
    ).toBe(0);
  });

  it('repointCompanies moves only companies of the tenant and environment and returns their ids', async () => {
    const from = proxy(tenantA, 'live');
    const to = proxy(tenantA, 'live');
    // The database refuses a pointer across environments, so the other environment has its own.
    const testCertificate = proxy(tenantA, 'test');
    await runWithTenant(tenantA, async () => {
      await repo.save(from, tenantA, 'live');
      await repo.save(to, tenantA, 'live');
      await repo.save(testCertificate, tenantA, 'test');
    });
    await point(companyA1, from.id);
    await point(companyA2, from.id);
    await point(companyATest, testCertificate.id); // other environment: must stay
    const moved = await runWithTenant(tenantA, () =>
      repo.repointCompanies(from.id, to.id, tenantA, 'live'),
    );
    expect(moved.sort()).toEqual([companyA1, companyA2].sort());
    const [{ certificate_id }] = await db.admin.query<
      Array<{ certificate_id: string }>
    >(
      `SELECT certificate_id FROM ${db.table('nfse_companies')} WHERE id = $1`,
      [companyATest],
    );
    expect(certificate_id).toBe(testCertificate.id);
    await point(companyATest, null);
    await point(companyA1, null);
    await point(companyA2, null);
  });

  it('company-scoped lookups behave as before', async () => {
    const cert = own(companyB, tenantB, 'live');
    await runWithTenant(tenantB, () => repo.save(cert, tenantB, 'live'));
    expect(
      (
        await runWithTenant(tenantB, () =>
          repo.findActiveByCompanyId(companyB, tenantB, 'live'),
        )
      )?.id,
    ).toBe(cert.id);
    expect(
      await runWithTenant(tenantB, () =>
        repo.existsActiveForCompany(companyB, tenantB, 'live'),
      ),
    ).toBe(true);
    expect(
      await runWithTenant(tenantA, () =>
        repo.findActiveByCompanyId(companyB, tenantA, 'live'),
      ),
    ).toBeNull();
  });
});
