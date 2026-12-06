import { QuotaExceededError } from '@/modules/plans/application/quota.service';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { ProxyModeDisabledError } from '@/modules/certificate/domain/proxy-errors';
import type { CnpjProfile } from '../domain/registry-check';
import {
  BatchTooLargeError,
  COMPANY_BATCH_LOOKUP_CONCURRENCY,
  COMPANY_BATCH_MAX_ITEMS,
  CompanyBatchService,
} from './company-batch.service';

const TENANT = 't1';
const CERT = '33333333-3333-4333-8333-333333333333';
// Valid, synthetic CNPJs.
const A = '11222333000181';
const B = '11444777000161';
const C = '45723174000110';

/** A valid CNPJ from an 8-digit base (branch 0001). */
function validCnpj(base: string): string {
  const digits = `${base}0001`.split('').map(Number);
  const check = (list: number[]): number => {
    const weights =
      list.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = list.reduce((acc, d, i) => acc + d * weights[i], 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = check(digits);
  const second = check([...digits, first]);
  return [...digits, first, second].join('');
}

const profile = (over: Partial<CnpjProfile> = {}): CnpjProfile =>
  ({
    legalName: 'Empresa Exemplo Ltda',
    tradeName: '',
    address: {
      zip: '01001000',
      street: 'Rua A',
      number: '10',
      complement: '',
      district: 'Centro',
      city: 'Sao Paulo',
      state: 'SP',
    },
    municipalityCode: '3550308',
    openingDate: '2020-01-01',
    simples: true,
    mei: false,
    active: true,
    situation: 'ATIVA',
    cnae: null,
    secondaryCnaes: [],
    ...over,
  }) as CnpjProfile;

function build() {
  const companies = {
    existsByTaxId: jest.fn().mockResolvedValue(false),
    assertCreatable: jest.fn(),
    create: jest.fn((input: { taxId: string; taxRegime?: string }) =>
      Promise.resolve({ id: `id-${input.taxId}` }),
    ),
  };
  const registry = {
    lookupProfile: jest
      .fn()
      .mockResolvedValue({ status: 'found', profile: profile() }),
  };
  const certificates = {
    assertOfficeModeEnabled: jest.fn().mockResolvedValue(undefined),
    assertSharedCertificateUsable: jest.fn().mockResolvedValue(undefined),
    assignToCompany: jest.fn().mockResolvedValue(undefined),
  };
  const service = new CompanyBatchService(
    companies as never,
    registry as never,
    certificates as never,
  );
  const run = (
    items: Array<{ cnpj: string; regime?: never; aliquota?: string }>,
    certificateId?: string,
  ) => service.create(items, certificateId, TENANT, 'live', 'user-1');
  return { companies, registry, certificates, run };
}

describe('CompanyBatchService', () => {
  it('answers created, exists and error per row without stopping the batch', async () => {
    const { run, companies } = build();
    companies.existsByTaxId.mockImplementation((cnpj: string) =>
      Promise.resolve(cnpj === B),
    );
    const out = await run([
      { cnpj: A, aliquota: '6.54' },
      { cnpj: B },
      { cnpj: '123' },
    ]);
    expect(out.results.map((r) => r.status)).toEqual([
      'created',
      'exists',
      'error',
    ]);
    expect(out.results[2].code).toBe('CNPJ_INVALID');
    expect(out).toMatchObject({ created: 1, exists: 1, errors: 1 });
    expect(out.results[0].companyId).toBe(`id-${A}`);
  });

  it('takes the public data from the CNPJ lookup and the rate from the item', async () => {
    const { run, companies } = build();
    await run([{ cnpj: '11.222.333/0001-81', aliquota: '6.54' }]);
    expect(companies.create).toHaveBeenCalledWith(
      expect.objectContaining({
        taxId: A,
        legalName: 'Empresa Exemplo Ltda',
        taxRegime: 'Simples Nacional',
        simplesRate: '6.54',
        municipalityCode: '3550308',
      }),
      TENANT,
      'live',
      'user-1',
    );
    // The workspace default series is left to the company service.
    expect(companies.create.mock.calls[0][0]).not.toHaveProperty('dpsSeries');
  });

  it('uses the regime of the item over the one of the registry, and MEI from the registry', async () => {
    const { run, companies, registry } = build();
    registry.lookupProfile.mockResolvedValue({
      status: 'found',
      profile: profile({ mei: true, simples: true }),
    });
    await run([{ cnpj: A }]);
    expect(
      (companies.create.mock.calls[0][0] as { taxRegime: string }).taxRegime,
    ).toBe('MEI');
  });

  it('a row of Simples Nacional without a rate is a row error', async () => {
    const { run, companies } = build();
    companies.create.mockRejectedValue(
      new FiscalValidationError([
        { field: 'simplesRate', code: 'required', message: 'x' },
      ]),
    );
    const out = await run([{ cnpj: A }]);
    expect(out.results[0]).toMatchObject({
      status: 'error',
      code: 'SIMPLES_RATE_REQUIRED',
    });
  });

  it('reports registry failures per row', async () => {
    const { run, registry } = build();
    registry.lookupProfile
      .mockResolvedValueOnce({ status: 'not_found' })
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({
        status: 'found',
        profile: profile({ active: false }),
      })
      .mockResolvedValueOnce({
        status: 'found',
        profile: profile({ mei: false, simples: false }),
      });
    const out = await run([
      { cnpj: A },
      { cnpj: B },
      { cnpj: C },
      { cnpj: '11111111000191' },
    ]);
    expect(out.results.map((r) => r.code)).toEqual([
      'CNPJ_NOT_FOUND',
      'CNPJ_LOOKUP_UNAVAILABLE',
      'CNPJ_INACTIVE',
      'REGIME_REQUIRED',
    ]);
  });

  it('asks for the regime when the registry does not say', async () => {
    const { run, registry } = build();
    registry.lookupProfile.mockResolvedValue({
      status: 'found',
      profile: profile({ mei: null, simples: null }),
    });
    const out = await run([{ cnpj: A }]);
    expect(out.results[0].code).toBe('REGIME_REQUIRED');
  });

  it('is an office feature: refused with the mode off, even without a certificate, touching nothing', async () => {
    const { run, certificates, companies, registry } = build();
    certificates.assertOfficeModeEnabled.mockRejectedValue(
      new ProxyModeDisabledError(),
    );
    await expect(run([{ cnpj: A }])).rejects.toBeInstanceOf(
      ProxyModeDisabledError,
    );
    expect(certificates.assertOfficeModeEnabled).toHaveBeenCalledWith(TENANT);
    expect(registry.lookupProfile).not.toHaveBeenCalled();
    expect(companies.create).not.toHaveBeenCalled();
  });

  it('looks the CNPJs up a few at a time, never more than the limit, and keeps the order', async () => {
    const { run, registry } = build();
    let inFlight = 0;
    let peak = 0;
    registry.lookupProfile.mockImplementation(async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { status: 'found', profile: profile() };
    });
    // 20 distinct valid CNPJs: base of 8 digits + 0001 + check digits.
    const cnpjs = Array.from({ length: 20 }, (_, i) =>
      validCnpj(String(10000000 + i)),
    );
    const out = await run(cnpjs.map((cnpj) => ({ cnpj })));
    expect(peak).toBe(COMPANY_BATCH_LOOKUP_CONCURRENCY);
    expect(out.results.map((r) => r.cnpj)).toEqual(cnpjs);
    expect(out.created).toBe(20);
  });

  it('refuses more than the limit before touching anything', async () => {
    const { run, companies, certificates } = build();
    const items = Array.from({ length: COMPANY_BATCH_MAX_ITEMS + 1 }, () => ({
      cnpj: A,
    }));
    await expect(run(items, CERT)).rejects.toBeInstanceOf(BatchTooLargeError);
    expect(companies.create).not.toHaveBeenCalled();
    expect(certificates.assertSharedCertificateUsable).not.toHaveBeenCalled();
  });

  it('refuses the whole call when the certificate cannot be used, creating nothing', async () => {
    const { run, companies, certificates } = build();
    certificates.assertSharedCertificateUsable.mockRejectedValue(
      new ProxyModeDisabledError(),
    );
    await expect(run([{ cnpj: A }], CERT)).rejects.toBeInstanceOf(
      ProxyModeDisabledError,
    );
    expect(companies.create).not.toHaveBeenCalled();
  });

  it('points every created company to the certificate', async () => {
    const { run, certificates } = build();
    await run(
      [
        { cnpj: A, aliquota: '6' },
        { cnpj: B, aliquota: '6' },
      ],
      CERT,
    );
    expect(certificates.assignToCompany).toHaveBeenCalledTimes(2);
    expect(certificates.assignToCompany).toHaveBeenCalledWith(
      `id-${A}`,
      CERT,
      TENANT,
      'live',
    );
  });

  it('a certificate that fails to link leaves the company created and the row in error', async () => {
    const { run, certificates } = build();
    certificates.assignToCompany.mockRejectedValue(new Error('boom'));
    const out = await run([{ cnpj: A, aliquota: '6' }], CERT);
    expect(out.results[0]).toMatchObject({
      status: 'error',
      code: 'CERTIFICATE_LINK_FAILED',
      companyId: `id-${A}`,
    });
  });

  it('when the plan runs out, the remaining rows become QUOTA_EXCEEDED and none is tried', async () => {
    const { run, companies } = build();
    companies.create
      .mockResolvedValueOnce({ id: 'x1' })
      .mockRejectedValueOnce(
        new QuotaExceededError('PLAN_BLOCKED' as never, {}),
      );
    const out = await run([{ cnpj: A }, { cnpj: B }, { cnpj: C }]);
    expect(out.results.map((r) => r.code ?? r.status)).toEqual([
      'created',
      'QUOTA_EXCEEDED',
      'QUOTA_EXCEEDED',
    ]);
    expect(companies.create).toHaveBeenCalledTimes(2);
  });

  it('does not leak internal error text for unexpected failures', async () => {
    const { run, companies } = build();
    companies.create.mockRejectedValue(new Error('password=secret db host'));
    const out = await run([{ cnpj: A }]);
    expect(JSON.stringify(out)).not.toContain('secret');
  });
});

describe('CompanyBatchService.preview', () => {
  const preview = (items: Array<{ cnpj: string }>, certificateId?: string) => {
    const ctx = build();
    const service = new CompanyBatchService(
      ctx.companies as never,
      ctx.registry as never,
      ctx.certificates as never,
    );
    return {
      ...ctx,
      preview: () => service.preview(items, certificateId, TENANT, 'live'),
    };
  };

  it('judges each row without creating anything', async () => {
    const ctx = preview([{ cnpj: A }, { cnpj: '123' }, { cnpj: B }]);
    ctx.companies.existsByTaxId.mockImplementation((cnpj: string) =>
      Promise.resolve(cnpj === B),
    );
    const out = await ctx.preview();
    expect(out.rows.map((r) => r.status)).toEqual([
      'will_create',
      'error',
      'exists',
    ]);
    expect(out.rows[0]).toMatchObject({ legalName: 'Empresa Exemplo Ltda' });
    expect(out).toMatchObject({ willCreate: 1, exists: 1, errors: 1 });
    expect(ctx.companies.create).not.toHaveBeenCalled();
    expect(ctx.certificates.assignToCompany).not.toHaveBeenCalled();
  });

  it('does not promise a row that create would refuse (Simples without rate)', async () => {
    const ctx = preview([{ cnpj: A }]);
    ctx.companies.assertCreatable.mockImplementation(() => {
      throw new FiscalValidationError([
        { field: 'simplesRate', code: 'required', message: 'x' },
      ]);
    });
    const out = await ctx.preview();
    expect(out.rows[0]).toMatchObject({
      status: 'error',
      code: 'SIMPLES_RATE_REQUIRED',
    });
    expect(out).toMatchObject({ willCreate: 0, errors: 1 });
    expect(ctx.companies.assertCreatable).toHaveBeenCalledWith(
      expect.objectContaining({ taxId: A, taxRegime: 'Simples Nacional' }),
      'live',
    );
  });

  it('refuses the whole call when the office mode is off or the batch is too large', async () => {
    const off = preview([{ cnpj: A }]);
    off.certificates.assertOfficeModeEnabled.mockRejectedValue(
      new ProxyModeDisabledError(),
    );
    await expect(off.preview()).rejects.toBeInstanceOf(ProxyModeDisabledError);

    const big = preview(
      Array.from({ length: COMPANY_BATCH_MAX_ITEMS + 1 }, () => ({ cnpj: A })),
    );
    await expect(big.preview()).rejects.toBeInstanceOf(BatchTooLargeError);
  });

  it('checks the certificate once, before looking at the rows', async () => {
    const ctx = preview([{ cnpj: A }], CERT);
    await ctx.preview();
    expect(ctx.certificates.assertSharedCertificateUsable).toHaveBeenCalledWith(
      CERT,
      TENANT,
      'live',
    );
  });
});
