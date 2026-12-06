import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { CertificateService } from '@/modules/certificate/application/certificate.service';
import type { CompanyService } from '../application/company.service';
import type { CompanyFiscalProfileService } from '../application/company-fiscal-profile.service';
import type { CompanyServiceTaxProfileService } from '../application/company-service-tax-profile.service';
import type { MunicipalityAgreementService } from '../application/municipality-agreement.service';
import type { ICompanyCertificateReader } from '../domain/i-company-certificate-reader';
import { CompanyController } from './company.controller';
import type { UpdateCompanyDto } from './company.dto';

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
    assignToCompany: jest.fn().mockResolvedValue(company),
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
  );
  return { controller, companyService, certificates };
}

describe('CompanyController PATCH certificateId', () => {
  it('points the company to the certificate when the caller can also view certificates', async () => {
    const { controller, certificates } = build();
    await controller.update(
      companyId,
      { certificateId } as UpdateCompanyDto,
      request(['nfse.companies.manage', 'nfse.certificates.view']),
    );
    expect(certificates.assignToCompany).toHaveBeenCalledWith(
      companyId,
      certificateId,
      't1',
      'live',
    );
  });

  it('answers 403 when the caller only manages companies, saving nothing', async () => {
    const { controller, certificates, companyService } = build();
    await expect(
      controller.update(
        companyId,
        { certificateId } as UpdateCompanyDto,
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
      { certificateId: null } as UpdateCompanyDto,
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
      { legalName: 'Nova' } as UpdateCompanyDto,
      request(['nfse.companies.manage']),
    );
    expect(companyService.update).toHaveBeenCalled();
    expect(certificates.assignToCompany).not.toHaveBeenCalled();
  });
});
