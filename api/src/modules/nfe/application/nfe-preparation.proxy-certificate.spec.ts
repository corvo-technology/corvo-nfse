import type { ConfigService } from '@nestjs/config';
import type { ICertificateRepository } from '@/modules/certificate/domain/certificate.repository';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { Company } from '@/modules/company/domain/company';
import type { ICompanyNfeSettingsRepository } from '@/modules/company/domain/company-nfe-settings.repository';
import { NfeEmissionPreconditions } from '@/modules/fiscal-core/application/nfe-emission-preconditions';
import { NfcePreparation } from '@/modules/nfce/application/nfce-preparation.service';
import { NfePreparation } from './nfe-preparation.service';
import { ProductFiscalService } from './fiscal/product-fiscal.service';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const COMPANY_ID = '00000000-0000-4000-8000-000000000001';
const CERT_ID = '00000000-0000-4000-8000-0000000000cc';

function setup(purpose: 'company' | 'proxy' | null) {
  const company = {
    id: COMPANY_ID,
    certificateId: purpose ? CERT_ID : null,
  } as unknown as Company;
  const findCert = jest
    .fn()
    .mockResolvedValue(purpose ? { id: CERT_ID, purpose } : null);
  const args = [
    {
      findById: jest.fn().mockResolvedValue(company),
    } as unknown as CompanyService,
    {
      // Unreachable for a proxy certificate: the precondition answers first.
      find: jest.fn().mockResolvedValue(null),
    } as unknown as ICompanyNfeSettingsRepository,
    new NfeEmissionPreconditions({
      get: () => true,
    } as unknown as ConfigService),
    new ProductFiscalService({
      lookup: () => Promise.resolve({ status: 'unavailable' }),
    }),
    { findById: findCert } as unknown as ICertificateRepository,
  ] as const;
  return {
    findCert,
    nfe: new NfePreparation(...args),
    nfce: new NfcePreparation(...args),
  };
}

describe('NF-e/NFC-e preparation with a procuração certificate', () => {
  it.each(['nfe', 'nfce'] as const)(
    '%s: a company pointing to a proxy certificate gets 422 PROXY_CERTIFICATE_NOT_ALLOWED',
    async (kind) => {
      const { findCert, ...preparations } = setup('proxy');
      const input = { companyId: COMPANY_ID } as never;
      await expect(
        preparations[kind].prepare(TENANT, 'test', input),
      ).rejects.toMatchObject({
        status: 422,
        response: expect.objectContaining({
          code: 'PROXY_CERTIFICATE_NOT_ALLOWED',
        }),
      });
      expect(findCert).toHaveBeenCalledWith(CERT_ID, TENANT, 'test');
    },
  );

  it.each(['nfe', 'nfce'] as const)(
    '%s: an own certificate or none does not trigger the proxy block',
    async (kind) => {
      for (const purpose of ['company', null] as const) {
        const preparations = setup(purpose);
        await expect(
          preparations[kind].prepare(TENANT, 'test', {
            companyId: COMPANY_ID,
          } as never),
        ).rejects.toMatchObject({
          response: expect.objectContaining({ code: 'COMPANY_NFE_INCOMPLETE' }),
        });
      }
    },
  );
});
