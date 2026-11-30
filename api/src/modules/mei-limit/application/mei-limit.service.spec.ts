import type { ConfigService } from '@nestjs/config';
import type { CompanyFiscalProfileService } from '@/modules/company/application/company-fiscal-profile.service';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { ICompanyRepository } from '@/modules/company/domain/company.repository';
import type { MeiLimitRepository } from '../infra/mei-limit.repository';
import { MeiLimitService } from './mei-limit.service';

const cents = (reais: number) => Math.round(reais * 100);

describe('MeiLimitService', () => {
  const revenue = jest.fn();
  const setManualRevenue = jest.fn();
  const findById = jest.fn();
  const registryOpeningDate = jest.fn();
  const save = jest.fn();
  const current = jest.fn();
  const settings: Record<string, unknown> = {};
  const now = new Date('2026-11-29T15:00:00Z');

  const company = (openingDate?: string) => ({
    id: 'company-1',
    taxId: '11222333000181',
    openingDate,
    update: jest.fn(),
  });

  const build = () =>
    new MeiLimitService(
      { revenue, setManualRevenue } as unknown as MeiLimitRepository,
      { findById, registryOpeningDate } as unknown as CompanyService,
      { save } as unknown as ICompanyRepository,
      { current } as unknown as CompanyFiscalProfileService,
      { get: (k: string) => settings[k] } as unknown as ConfigService,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    for (const k of Object.keys(settings)) delete settings[k];
    findById.mockResolvedValue(company());
    current.mockResolvedValue({ taxRegime: 'MEI' });
    revenue.mockResolvedValue({ corvo: 0, portal: 0, manual: 0 });
  });

  it('is not applicable to any other regime, and reads no revenue', async () => {
    current.mockResolvedValue({ taxRegime: 'SIMPLES_NACIONAL' });
    await expect(
      build().status('t', 'live', 'company-1', 2026),
    ).resolves.toEqual({ applicable: false, year: 2026 });
    expect(revenue).not.toHaveBeenCalled();
    await expect(
      build().warningsFor('t', 'live', 'company-1', 999999, now),
    ).resolves.toEqual([]);
  });

  it('answers the figures of a MEI with the note about NF-e and NFC-e outside Corvo', async () => {
    revenue.mockResolvedValue({
      corvo: cents(40000),
      portal: cents(5000),
      manual: cents(1000),
    });
    const view = await build().status('t', 'live', 'company-1', 2026);
    expect(view).toMatchObject({
      applicable: true,
      year: 2026,
      limit: 81000,
      toleranceLimit: 97200,
      proportional: false,
      revenue: { total: 46000, corvo: 40000, portal: 5000, manual: 1000 },
      remaining: 35000,
      status: 'ok',
    });
    expect((view as { note: string }).note).toMatch(/NF-e and NFC-e/);
  });

  it('reads MEI_ANNUAL_LIMIT', async () => {
    settings.MEI_ANNUAL_LIMIT = 100000;
    const view = await build().status('t', 'live', 'company-1', 2026);
    expect(view).toMatchObject({ limit: 100000, toleranceLimit: 120000 });
  });

  it('sizes the limit of the opening year and saves the date taken from the registry', async () => {
    const found = company();
    findById.mockResolvedValue(found);
    registryOpeningDate.mockResolvedValue('2026-06-10');
    const view = await build().status('t', 'live', 'company-1', 2026);
    expect(view).toMatchObject({
      proportional: true,
      limit: 47250,
      openingDate: '2026-06-10',
    });
    expect(found.update).toHaveBeenCalledWith({ openingDate: '2026-06-10' });
    expect(save).toHaveBeenCalled();
  });

  it('uses the full limit when the opening date is unknown', async () => {
    registryOpeningDate.mockResolvedValue(undefined);
    const view = await build().status('t', 'live', 'company-1', 2026);
    expect(view).toMatchObject({
      proportional: false,
      limit: 81000,
      openingDate: null,
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('saves the manual revenue and answers the new figures', async () => {
    revenue.mockResolvedValue({ corvo: 0, portal: 0, manual: cents(2500) });
    const view = await build().setManualRevenue(
      't',
      'live',
      'company-1',
      2026,
      2500,
    );
    expect(setManualRevenue).toHaveBeenCalledWith('t', 'company-1', 2026, 2500);
    expect(view).toMatchObject({ revenue: { manual: 2500, total: 2500 } });
  });

  describe('warningsFor', () => {
    it('warns when the note passes the limit, and with the tolerance code past 120%', async () => {
      revenue.mockResolvedValue({ corvo: cents(80000), portal: 0, manual: 0 });
      const service = build();
      await expect(
        service.warningsFor('t', 'live', 'company-1', 1000, now),
      ).resolves.toEqual([]);
      await expect(
        service.warningsFor('t', 'live', 'company-1', 1500, now),
      ).resolves.toMatchObject([{ code: 'MEI_LIMIT_EXCEEDED' }]);
      await expect(
        service.warningsFor('t', 'live', 'company-1', 17500, now),
      ).resolves.toMatchObject([{ code: 'MEI_LIMIT_TOLERANCE_EXCEEDED' }]);
    });

    it('counts the three sources together', async () => {
      revenue.mockResolvedValue({
        corvo: cents(30000),
        portal: cents(30000),
        manual: cents(20000),
      });
      await expect(
        build().warningsFor('t', 'live', 'company-1', 1500, now),
      ).resolves.toMatchObject([{ code: 'MEI_LIMIT_EXCEEDED' }]);
    });

    it('never warns in the test environment', async () => {
      revenue.mockResolvedValue({ corvo: cents(200000), portal: 0, manual: 0 });
      await expect(
        build().warningsFor('t', 'test', 'company-1', 1000, now),
      ).resolves.toEqual([]);
    });

    it('never fails the emission: an error reading the limit means no warning', async () => {
      revenue.mockRejectedValue(new Error('db down'));
      await expect(
        build().warningsFor('t', 'live', 'company-1', 1000, now),
      ).resolves.toEqual([]);
    });

    it('counts an NF-e by the vNF of its items', async () => {
      revenue.mockResolvedValue({ corvo: cents(80000), portal: 0, manual: 0 });
      const warnings = await build().warningsForGoods(
        't',
        'live',
        'company-1',
        [{ quantity: 2, unitPrice: 600, freight: 10 }],
      );
      expect(warnings).toMatchObject([{ code: 'MEI_LIMIT_EXCEEDED' }]);
      expect(warnings[0].message).toContain('R$ 81.210,00');
    });
  });
});
