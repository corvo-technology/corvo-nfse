import { Certificate, CertificateProps } from '../domain/certificate';
import { ICertificateRepository } from '../domain/certificate.repository';
import {
  ActiveCertificateMissingError,
  CertificateExpiredError,
} from '../domain/errors';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { Company } from '@/modules/company/domain/company';
import { CertificateEncryptor } from '../infra/aes-encryptor';
import { CertificateResolver } from './certificate-resolver';
import { OwnCertificateStrategy } from './own-certificate.strategy';
import { ProxyCertificateStrategy } from './proxy-certificate.strategy';

const TENANT = '00000000-0000-4000-8000-000000000001';
const COMPANY_TAX_ID = '11222333000181';

function company(certificateId: string | null, environment = 'live'): Company {
  return Company.reconstitute({
    id: 'company-1',
    tenantId: TENANT,
    legalName: 'Empresa Teste',
    taxId: COMPANY_TAX_ID,
    certificateId,
    fiscalSchemaVersion: 'v2_02',
    dpsSeries: '1',
    proxyStatus: 'unknown' as const,
    proxyCheckedAt: null,
    proxyLastError: null,
    environment: environment as 'live',
    status: 'ready',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

function certificate(overrides: Partial<CertificateProps> = {}): Certificate {
  return Certificate.reconstitute({
    id: 'cert-1',
    companyId: 'company-1',
    tenantId: TENANT,
    environment: 'live',
    purpose: 'company',
    holder: { taxId: COMPANY_TAX_ID, kind: 'cnpj', name: 'EMPRESA TESTE' },
    serialNumber: '01',
    issuer: 'CN=AC',
    subject: 'CN=EMPRESA TESTE',
    fingerprint: 'FP',
    validFrom: new Date(Date.now() - 86_400_000),
    validUntil: new Date(Date.now() + 86_400_000),
    status: 'active',
    encryptedBlob: Buffer.from('b'),
    encryptedDek: Buffer.from('d'),
    dekIv: Buffer.from('i'),
    createdAt: new Date(),
    ...overrides,
  });
}

const bundle = (value: unknown) =>
  Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));

describe('CertificateResolver', () => {
  let companies: jest.Mocked<Pick<ICompanyRepository, 'findByIdAndTenantId'>>;
  let certificates: jest.Mocked<Pick<ICertificateRepository, 'findById'>>;
  let encryptor: { decrypt: jest.Mock };
  let resolver: CertificateResolver;

  beforeEach(() => {
    companies = { findByIdAndTenantId: jest.fn() };
    certificates = { findById: jest.fn() };
    encryptor = {
      decrypt: jest
        .fn()
        .mockResolvedValue(
          bundle({ version: 2, pfx: 'cGZ4', password: 'segredo' }),
        ),
    };
    resolver = new CertificateResolver(
      companies as unknown as ICompanyRepository,
      certificates as unknown as ICertificateRepository,
      encryptor as unknown as CertificateEncryptor,
      new OwnCertificateStrategy(),
      new ProxyCertificateStrategy(),
    );
  });

  const resolve = () =>
    resolver.forCompany('company-1', TENANT, 'live', 'nfse.issue');

  it('fails with the "missing certificate" error when the company points to none', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company(null));
    await expect(resolve()).rejects.toBeInstanceOf(
      ActiveCertificateMissingError,
    );
    expect(certificates.findById).not.toHaveBeenCalled();
  });

  it('fails with the "missing certificate" error when the company is gone', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(null);
    await expect(resolve()).rejects.toBeInstanceOf(
      ActiveCertificateMissingError,
    );
  });

  it('a revoked certificate counts as missing, as it did before the pointer', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(certificate({ status: 'revoked' }));
    await expect(resolve()).rejects.toBeInstanceOf(
      ActiveCertificateMissingError,
    );
  });

  it('a certificate already marked expired reports the expiry, not a missing certificate', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(certificate({ status: 'expired' }));
    await expect(resolve()).rejects.toBeInstanceOf(CertificateExpiredError);
  });

  it('fails with CertificateExpiredError when the active certificate is past its validity', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(
      certificate({ validUntil: new Date(Date.now() - 1000) }),
    );
    await expect(resolve()).rejects.toBeInstanceOf(CertificateExpiredError);
    expect(encryptor.decrypt).not.toHaveBeenCalled();
  });

  it('never uses the certificate of another company of the same tenant and environment', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(
      certificate({ companyId: 'company-2' }),
    );
    await expect(resolve()).rejects.toBeInstanceOf(
      ActiveCertificateMissingError,
    );
    expect(encryptor.decrypt).not.toHaveBeenCalled();
  });

  it('never uses a certificate of another environment, even if the pointer says so', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1', 'live'));
    certificates.findById.mockResolvedValue(
      certificate({ environment: 'test' }),
    );
    await expect(resolve()).rejects.toBeInstanceOf(
      ActiveCertificateMissingError,
    );
  });

  it('never uses a certificate of another tenant', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(
      certificate({ tenantId: 'other-tenant' }),
    );
    await expect(resolve()).rejects.toBeInstanceOf(
      ActiveCertificateMissingError,
    );
  });

  it('keeps the "upload it again" error for a legacy bundle without a stored password', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(certificate());
    encryptor.decrypt.mockResolvedValue(Buffer.from([0x30, 0x82, 0x01, 0x00]));
    await expect(resolve()).rejects.toThrow(
      'Legacy certificate has no stored password; upload it again',
    );
  });

  it('rejects a bundle of another version', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(certificate());
    encryptor.decrypt.mockResolvedValue(
      bundle({ version: 1, pfx: 'cGZ4', password: 'x' }),
    );
    await expect(resolve()).rejects.toThrow(
      'Invalid certificate bundle; upload it again',
    );
  });

  it('an own certificate signs as the company and has no portal query tax id', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(certificate());

    const resolved = await resolve();

    expect(resolved).toEqual({
      certificateId: 'cert-1',
      pfxBuffer: Buffer.from('pfx'),
      password: 'segredo',
      source: 'own',
      holder: { taxId: COMPANY_TAX_ID, kind: 'cnpj', name: 'EMPRESA TESTE' },
      eventAuthor: { cnpj: COMPANY_TAX_ID },
    });
    expect(resolved.portalQueryCnpj).toBeUndefined();
    expect(certificates.findById).toHaveBeenCalledWith(
      'cert-1',
      TENANT,
      'live',
    );
  });

  it('an e-CPF certificate of a company stays an own certificate signing as the company', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(
      certificate({
        holder: { taxId: '52998224725', kind: 'cpf', name: 'FULANO TESTE' },
      }),
    );
    const resolved = await resolve();
    expect(resolved.source).toBe('own');
    expect(resolved.eventAuthor).toEqual({ cnpj: COMPANY_TAX_ID });
  });

  it('a proxy certificate goes to the proxy strategy: signs as its holder, queries the portal for the company', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(
      certificate({
        purpose: 'proxy',
        holder: { taxId: '99888777000155', kind: 'cnpj', name: 'ESCRITORIO' },
      }),
    );
    const resolved = await resolve();
    expect(resolved.source).toBe('proxy');
    expect(resolved.eventAuthor).toEqual({ cnpj: '99888777000155' });
    expect(resolved.portalQueryCnpj).toBe(COMPANY_TAX_ID);
  });

  it('a proxy certificate is refused for NF-e before any credential is built', async () => {
    companies.findByIdAndTenantId.mockResolvedValue(company('cert-1'));
    certificates.findById.mockResolvedValue(certificate({ purpose: 'proxy' }));
    await expect(
      resolver.forCompany('company-1', TENANT, 'live', 'nfe'),
    ).rejects.toMatchObject({
      response: { code: 'PROXY_CERTIFICATE_NOT_ALLOWED' },
    });
  });
});
