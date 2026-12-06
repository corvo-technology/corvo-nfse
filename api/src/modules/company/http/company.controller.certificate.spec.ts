import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { CertificateService } from '@/modules/certificate/application/certificate.service';
import type { CompanyService } from '../application/company.service';
import type { CompanyFiscalProfileService } from '../application/company-fiscal-profile.service';
import type { CompanyServiceTaxProfileService } from '../application/company-service-tax-profile.service';
import type { MunicipalityAgreementService } from '../application/municipality-agreement.service';
import type { ICompanyCertificateReader } from '../domain/i-company-certificate-reader';
import type { CompanyBatchService } from '../application/company-batch.service';
import { CertificateNotUsableError } from '@/modules/certificate/domain/proxy-errors';
import { CompanyController } from './company.controller';

const companyId = '11111111-1111-4111-8111-111111111111';
const certificateId = '22222222-2222-4222-8222-222222222222';

const context = (permissions: string[]): AuthContext => ({
  authUserId: 'user-1',
  productKey: 'corvo',
  userId: 'membership-1',
  tenantId: 't1',
  activeTenantId: 't1',
  role: 'manager',
  contextType: 'tenant',
  platformRole: null,
  platformPermissions: [],
  permissions,
  isPlatformAdmin: false,
  executionEnvironment: 'live',
});
const request = (permissions: string[]) =>
  ({ authContext: context(permissions) }) as RequestWithAuthContext;

function build() {
  const company = {
    id: companyId,
    toSnapshot: () => ({ id: companyId }),
    getSetupGapsWithCert: () => [],
  };
  const companyService = {
    update: jest.fn().mockResolvedValue(company),
    syncSetupStatus: jest.fn().mockResolvedValue(company),
    currentRegime: jest.fn().mockResolvedValue(null),
  };
  const certificates = {
    assertAssignable: jest
      .fn()
      .mockResolvedValue({ company, certificate: null }),
    assignToCompany: jest.fn().mockResolvedValue(company),
  };
  const batch = {
    create: jest.fn().mockResolvedValue({
      results: [],
      created: 0,
      exists: 0,
      errors: 0,
    }),
  };
  const controller = new CompanyController(
    companyService as unknown as CompanyService,
    {
      hasActiveCertificate: jest.fn().mockResolvedValue(true),
    } as unknown as ICompanyCertificateReader,
    {} as CompanyFiscalProfileService,
    {} as CompanyServiceTaxProfileService,
    {} as MunicipalityAgreementService,
    certificates as unknown as CertificateService,
    batch as unknown as CompanyBatchService,
  );
  return { controller, companyService, certificates, batch };
}

describe('CompanyController PATCH certificateId', () => {
  it('points the company to the certificate when the caller can also view certificates', async () => {
    const { controller, certificates } = build();
    await controller.update(
      companyId,
      { certificateId },
      request(['nfse.companies.manage', 'nfse.certificates.view']),
    );
    expect(certificates.assignToCompany).toHaveBeenCalledWith(
      companyId,
      certificateId,
      't1',
      'live',
    );
  });

  it('a refused certificate leaves the other fields of the request unsaved', async () => {
    const { controller, companyService, certificates } = build();
    certificates.assertAssignable.mockRejectedValue(
      new CertificateNotUsableError(),
    );
    await expect(
      controller.update(
        companyId,
        { certificateId, legalName: 'Novo Nome' },
        request(['nfse.companies.manage', 'nfse.certificates.view']),
      ),
    ).rejects.toBeInstanceOf(CertificateNotUsableError);
    expect(companyService.update).not.toHaveBeenCalled();
    expect(certificates.assignToCompany).not.toHaveBeenCalled();
  });

  it('checks the certificate (null included) before saving the company', async () => {
    const { controller, companyService, certificates } = build();
    await controller.update(
      companyId,
      { certificateId: null },
      request(['nfse.companies.manage', 'nfse.certificates.view']),
    );
    expect(certificates.assertAssignable).toHaveBeenCalledWith(
      companyId,
      null,
      't1',
      'live',
    );
    expect(
      certificates.assertAssignable.mock.invocationCallOrder[0],
    ).toBeLessThan(companyService.update.mock.invocationCallOrder[0]);
  });

  it('answers 403 when the caller only manages companies, saving nothing', async () => {
    const { controller, certificates, companyService } = build();
    await expect(
      controller.update(
        companyId,
        { certificateId },
        request(['nfse.companies.manage']),
      ),
    ).rejects.toMatchObject({ name: 'TenantPermissionDeniedError' });
    expect(certificates.assignToCompany).not.toHaveBeenCalled();
    expect(companyService.update).not.toHaveBeenCalled();
  });

  it('null detaches the company', async () => {
    const { controller, certificates } = build();
    await controller.update(
      companyId,
      { certificateId: null },
      request(['nfse.certificates.view']),
    );
    expect(certificates.assignToCompany).toHaveBeenCalledWith(
      companyId,
      null,
      't1',
      'live',
    );
  });

  it('a PATCH without certificateId never touches the pointer (mode 1)', async () => {
    const { controller, certificates, companyService } = build();
    await controller.update(
      companyId,
      { legalName: 'Nova' },
      request(['nfse.companies.manage']),
    );
    expect(companyService.update).toHaveBeenCalled();
    expect(certificates.assignToCompany).not.toHaveBeenCalled();
  });
});

describe('CompanyController POST /companies/batch', () => {
  const items = [{ cnpj: '11222333000181' }];

  it('hands the rows to the batch service for the caller workspace', async () => {
    const { controller, batch } = build();
    await controller.createBatch({ items }, request(['nfse.companies.manage']));
    expect(batch.create).toHaveBeenCalledWith(
      items,
      undefined,
      't1',
      'live',
      expect.anything(),
    );
  });

  it('answers 403 when a certificate is sent and the caller cannot view certificates', async () => {
    const { controller, batch } = build();
    await expect(
      controller.createBatch(
        { items, certificateId },
        request(['nfse.companies.manage']),
      ),
    ).rejects.toThrow();
    expect(batch.create).not.toHaveBeenCalled();
  });

  it('accepts the certificate when the caller can view certificates', async () => {
    const { controller, batch } = build();
    await controller.createBatch(
      { items, certificateId },
      request(['nfse.companies.manage', 'nfse.certificates.view']),
    );
    expect(batch.create).toHaveBeenCalledWith(
      items,
      certificateId,
      't1',
      'live',
      expect.anything(),
    );
  });
});

describe('CompanyController public view', () => {
  it('never lets a tax id out through the proxy refusal text', async () => {
    const { controller, companyService } = build();
    const refused = {
      id: companyId,
      toSnapshot: () => ({
        id: companyId,
        proxyStatus: 'problem',
        proxyLastError:
          'O certificado de Fulano (123.456.789-09) nao tem procuracao de 11222333000181.',
      }),
      getSetupGapsWithCert: () => [],
    };
    companyService.syncSetupStatus.mockResolvedValue(refused);
    const response = await controller.update(
      companyId,
      {},
      request(['nfse.companies.manage']),
    );
    const text = JSON.stringify(response);
    expect(text).not.toContain('11222333000181');
    expect(text).not.toContain('123.456');
    expect(text).toContain('procuracao');
  });
});
