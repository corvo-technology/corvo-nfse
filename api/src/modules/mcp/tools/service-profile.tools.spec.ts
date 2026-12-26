import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { NewServiceTaxProfile } from '@/modules/company/domain/service-tax-profile.repository';
import { validateServiceTaxProfile } from '@/modules/company/domain/service-tax-profile.validator';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import {
  createServiceProfileCreateHandler,
  createServiceProfileListHandler,
  createServiceProfileUpdateHandler,
} from './service-profile.tools';

const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;
const companyId = '09947127-2702-4f6d-9da8-cb463608d812';
const profileId = '19947127-2702-4f6d-9da8-cb463608d812';
const profile = {
  id: profileId,
  tenantId: 'tenant-1',
  companyId,
  name: 'Consultoria',
  serviceCode: '010101',
  municipalServiceCode: null,
  nbsCode: null,
  cst: '000',
  classCode: '000001',
  operationIndicator: '100301',
  operationNature: 'SERVICE',
  regimeApplicability: [],
  incidenceMunicipalityCode: '3550308',
  issTaxation: 'NORMAL',
  issRate: '3.00',
  issWithholdingDefault: false,
  withholdingPolicy: 'NONE_CONFIRMED',
  withholdingRates: {},
  effectiveFrom: '2026-01-01',
  effectiveUntil: null,
  classificationSource: 'manual',
  reviewStatus: 'unreviewed',
  catalogVersion: null,
  createdAt: new Date(),
};
const MISSING_INDOP = new FiscalValidationError([
  {
    field: 'operationIndicator',
    code: 'incomplete_classification',
    message:
      'Perfil de serviço incompleto: falta o indicador de operação (cIndOp). Preencha CST, cClassTrib e cIndOp juntos ou deixe os três vazios.',
  },
]);

describe('service profile tools', () => {
  const findById = jest.fn();
  const list = jest.fn();
  const upsert = jest.fn();
  const profileFind = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    findById.mockResolvedValue({ id: companyId });
    list.mockResolvedValue([profile]);
    upsert.mockResolvedValue(profile);
    profileFind.mockResolvedValue(profile);
  });

  it('lists the profiles with the classification codes', async () => {
    const result = await createServiceProfileListHandler(
      { list },
      { findById },
    )({ company_id: companyId, date: '2026-10-13' }, ctx);
    expect(result.profiles[0]).toMatchObject({
      id: profileId,
      service_code: '010101',
      cst: '000',
      class_code: '000001',
      operation_indicator: '100301',
      iss_rate: '3.00',
    });
    expect(list).toHaveBeenCalledWith(companyId, 'tenant-1', '2026-10-13');
    expect(findById).toHaveBeenCalledWith(companyId, 'tenant-1', 'test');
  });

  it('creates a profile through the same service as the REST endpoint', async () => {
    await createServiceProfileCreateHandler({ upsert }, { findById })(
      {
        company_id: companyId,
        name: 'Consultoria',
        service_code: '010101',
        cst: '000',
        class_code: '000001',
        operation_indicator: '100301',
        effective_from: '2026-01-01',
      },
      ctx,
    );
    expect(upsert).toHaveBeenCalledWith(
      companyId,
      'tenant-1',
      null,
      expect.objectContaining({
        serviceCode: '010101',
        cst: '000',
        classCode: '000001',
        operationIndicator: '100301',
        reviewStatus: 'unreviewed',
      }),
    );
  });

  it('lets the incomplete-classification refusal through', async () => {
    upsert.mockRejectedValue(MISSING_INDOP);
    await expect(
      createServiceProfileCreateHandler({ upsert }, { findById })(
        {
          company_id: companyId,
          name: 'Consultoria',
          service_code: '010101',
          cst: '000',
          class_code: '000001',
          effective_from: '2026-01-01',
        },
        ctx,
      ),
    ).rejects.toThrow('falta o indicador de operação (cIndOp)');
  });

  it('refuses a blank approximate state rate, which skips the REST DTO', async () => {
    upsert.mockImplementation(
      (
        _company: string,
        _tenant: string,
        _id: string | null,
        input: NewServiceTaxProfile,
      ) => {
        const issues = validateServiceTaxProfile(input);
        return issues.length > 0
          ? Promise.reject(new FiscalValidationError(issues))
          : Promise.resolve(profile);
      },
    );
    await expect(
      createServiceProfileCreateHandler({ upsert }, { findById })(
        {
          company_id: companyId,
          name: 'Consultoria',
          service_code: '010101',
          approximate_tax_rates: {
            federal: '13.45',
            state: '',
            municipal: '4.91',
          },
          effective_from: '2026-01-01',
        },
        ctx,
      ),
    ).rejects.toThrow('approximateTaxRates.state');
  });

  it('requires name, service_code and effective_from on create', async () => {
    await expect(
      createServiceProfileCreateHandler({ upsert }, { findById })(
        { company_id: companyId, name: 'x' },
        ctx,
      ),
    ).rejects.toThrow('service_code, effective_from required');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('updates only what was sent, keeping the rest of the profile', async () => {
    await createServiceProfileUpdateHandler(
      { upsert, findById: profileFind },
      { findById },
    )({ company_id: companyId, profile_id: profileId, iss_rate: '5.00' }, ctx);
    expect(upsert).toHaveBeenCalledWith(
      companyId,
      'tenant-1',
      profileId,
      expect.objectContaining({
        issRate: '5.00',
        cst: '000',
        operationIndicator: '100301',
      }),
    );
  });

  it('rejects an unknown profile on update', async () => {
    profileFind.mockResolvedValue(null);
    await expect(
      createServiceProfileUpdateHandler(
        { upsert, findById: profileFind },
        { findById },
      )({ company_id: companyId, profile_id: profileId, name: 'x' }, ctx),
    ).rejects.toThrow('not found');
  });
});
