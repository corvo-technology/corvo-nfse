import { randomUUID } from 'node:crypto';
import {
  createPostgresHarness,
  describePostgres,
  type PostgresHarness,
} from '@/modules/nfe/testing/postgres-harness';
import { CompanyOrmEntity } from '@/modules/company/infra/company.orm-entity';
import { TypeOrmCompanyRepository } from '@/modules/company/infra/typeorm-company.repository';
import type { MunicipalityAgreementService } from '@/modules/company/application/municipality-agreement.service';
import { CertificateOrmEntity } from '../infra/certificate.orm-entity';
import { TypeOrmCertificateRepository } from '../infra/typeorm-certificate.repository';
import type { CertificateEncryptor } from '../infra/aes-encryptor';
import type { CertificateParserService } from '../domain/certificate-parser.service';
import type { Certificate } from '../domain/certificate';
import { CertificateService } from './certificate.service';

/** Upload and revoke against real PostgreSQL, as a role that RLS applies to. */
describePostgres('certificate upload with real transactions', () => {
  let h: PostgresHarness;
  let failNextActiveInsert = false;

  const parsed = () => ({
    serialNumber: '01',
    issuer: 'CN=AC Teste',
    subject: 'CN=EMPRESA TESTE:11222333000181',
    fingerprint: randomUUID(),
    validFrom: new Date(Date.now() - 86_400_000),
    validUntil: new Date(Date.now() + 365 * 86_400_000),
    p12Buffer: Buffer.from('fake-p12'),
    taxId: '11222333000181',
    holder: {
      taxId: '11222333000181',
      kind: 'cnpj' as const,
      name: 'EMPRESA TESTE',
    },
  });

  let certificates: TypeOrmCertificateRepository;
  let companies: TypeOrmCompanyRepository;
  let service: CertificateService;

  const upload = () =>
    service.upload(
      h.companyId,
      h.tenantId,
      Buffer.from('p12'),
      'segredo',
      'test',
    );
  const rows = async () =>
    h.admin.query<Array<{ id: string; status: string }>>(
      `SELECT id, status FROM "${h.schema}".nfse_certificates WHERE company_id = $1 ORDER BY created_at`,
      [h.companyId],
    );
  const pointer = async () =>
    (
      await h.admin.query<Array<{ certificate_id: string | null }>>(
        `SELECT certificate_id FROM "${h.schema}".nfse_companies WHERE id = $1`,
        [h.companyId],
      )
    )[0].certificate_id;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    h = await createPostgresHarness('cert_upload');
    const real = new TypeOrmCertificateRepository(
      h.runtime.getRepository(CertificateOrmEntity),
      h.transactions,
    );
    // Same repository, except the insert of the new active certificate can be made to fail.
    certificates = Object.create(real) as TypeOrmCertificateRepository;
    certificates.save = (
      certificate: Certificate,
      tenantId: string,
      environment: 'test' | 'live',
    ) => {
      if (failNextActiveInsert && certificate.status === 'active')
        return Promise.reject(new Error('insert failed'));
      return real.save(certificate, tenantId, environment);
    };
    companies = new TypeOrmCompanyRepository(
      h.runtime.getRepository(CompanyOrmEntity),
      h.transactions,
    );
    service = new CertificateService(
      certificates,
      companies,
      {
        encrypt: () =>
          Promise.resolve({
            encryptedBlob: Buffer.from('b'),
            encryptedDek: Buffer.from('d'),
            dekIv: Buffer.from('i'),
          }),
      } as unknown as CertificateEncryptor,
      {
        parseP12: () => parsed(),
        extractCNPJFromSubject: () => '11222333000181',
      } as unknown as CertificateParserService,
      {
        refresh: () => Promise.resolve(null),
      } as unknown as MunicipalityAgreementService,
      { record: () => Promise.resolve() },
      { publishBestEffort: () => undefined } as never,
      h.unitOfWork,
      {
        assertCanEnter: () => undefined,
        assertTenantEnabled: () => Promise.resolve(),
      } as never,
    );
    // The fixture company has this tax id.
  }, 180000);

  afterAll(async () => {
    await h?.close();
  });

  it('a company loaded before the upload does not put the old pointer back when saved', async () => {
    const first = await upload();
    const stale = await companies.findByIdAndTenantId(
      h.companyId,
      h.tenantId,
      'test',
    );
    const second = await upload();
    expect(second.id).not.toBe(first.id);
    expect(await pointer()).toBe(second.id);

    // `stale` still points to the first certificate in memory.
    expect(stale?.certificateId).toBe(first.id);
    await companies.save(stale!, h.tenantId);

    expect(await pointer()).toBe(second.id);
  });

  it('when the insert of the new certificate fails, the old one stays active and the pointer does not move', async () => {
    const before = await pointer();
    const activeBefore = (await rows()).filter((r) => r.status === 'active');
    expect(activeBefore).toHaveLength(1);

    failNextActiveInsert = true;
    try {
      await expect(upload()).rejects.toThrow('insert failed');
    } finally {
      failNextActiveInsert = false;
    }

    expect(await pointer()).toBe(before);
    const activeAfter = (await rows()).filter((r) => r.status === 'active');
    expect(activeAfter).toEqual(activeBefore);
  });

  it('revoking clears the pointer', async () => {
    const current = await pointer();
    await service.revoke(current!, h.tenantId, 'test');
    expect(await pointer()).toBeNull();
  });
});
