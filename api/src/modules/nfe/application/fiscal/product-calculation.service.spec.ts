import type { CompanyService } from '@/modules/company/application/company.service';
import type { ICompanyNfeSettingsRepository } from '@/modules/company/domain/company-nfe-settings.repository';
import type { NfeSettings } from '@/modules/company/domain/nfe-settings';
import type { IbptFile } from '../../infra/ibpt/ibpt-table';
import { IBPT_FIXTURE_SP, fixtureIbptTable } from '../../testing/ibpt-fixture';
import { ProductCalculationService } from './product-calculation.service';
import { ProductFiscalService } from './product-fiscal.service';

const settings = (overrides: Partial<NfeSettings> = {}): NfeSettings => ({
  companyId: 'c1',
  tenantId: 't1',
  stateRegistration: '110042490114',
  crt: 1,
  defaultSeries: 1,
  nfceDefaultSeries: 1,
  nfceAutoOffline: false,
  defaultNatOp: 'Venda',
  defaultCsosn: '102',
  defaultOrigin: 0,
  defaultPisCst: '49',
  defaultCofinsCst: '49',
  pCredSN: null,
  enabledAt: null,
  ...overrides,
});

function setup(
  options: {
    settings?: NfeSettings | null;
    state?: string | null;
    regime?: string | null;
    table?: IbptFile;
  } = {},
) {
  const stored = options.settings === undefined ? settings() : options.settings;
  const service = new ProductCalculationService(
    {
      findById: jest.fn().mockResolvedValue({
        addressState: options.state === undefined ? 'SP' : options.state,
      }),
      currentRegime: jest
        .fn()
        .mockResolvedValue({ taxRegime: options.regime ?? null }),
    } as unknown as CompanyService,
    {
      find: jest.fn().mockResolvedValue(stored),
    } as unknown as ICompanyNfeSettingsRepository,
    new ProductFiscalService(fixtureIbptTable(options.table)),
  );
  return (items: Record<string, unknown>[]) =>
    service.calculate('t1', 'test', {
      companyId: 'c1',
      items: items as never,
    });
}

const item = (overrides: Record<string, unknown> = {}) => ({
  ncm: '61091000',
  cfop: '5102',
  quantity: 2,
  unitPrice: 10,
  ...overrides,
});

describe('ProductCalculationService', () => {
  // The fixture table is valid through 2026-12-31: the clock is fixed inside that window (only Date is faked),
  // so these tests do not depend on the real date.
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-06-15T15:00:00Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('warns IBPT_TABLE_EXPIRED when the issue date is after the validTo of the table, keeping the rates of the last version', async () => {
    const expired: IbptFile = { ...IBPT_FIXTURE_SP, validTo: '2026-06-30' };
    // 2026-07-01 12:00 in Brasília, the day after the table expired.
    jest.setSystemTime(new Date('2026-07-01T15:00:00Z'));
    const result = await setup({ table: expired })([item()]);
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'IBPT_TABLE_EXPIRED' }),
    ]);
    expect(result.items[0].approximateTaxes).toMatchObject({
      total: '5.60',
      percent: '28.00',
      version: 'TEST.1',
    });
    expect(result.items[0].vTotTrib).toBe('5.60');
  });

  it('does not warn on the last day of the table (2026-06-30 at 23:30 in Brasília)', async () => {
    const lastDay: IbptFile = { ...IBPT_FIXTURE_SP, validTo: '2026-06-30' };
    jest.setSystemTime(new Date('2026-07-01T02:30:00Z'));
    const result = await setup({ table: lastDay })([item()]);
    expect(result.warnings).toEqual([]);
  });

  it('answers the contract: per item and totals, money as 2-place strings', async () => {
    const result = await setup()([item()]);
    expect(result).toEqual({
      items: [
        {
          nItem: 1,
          vProd: '20.00',
          vTotTrib: '5.60',
          icmsSn: { csosn: '102' },
          approximateTaxes: {
            federal: '2.00',
            state: '3.60',
            municipal: '0.00',
            total: '5.60',
            percent: '28.00',
            source: 'IBPT',
            version: 'TEST.1',
          },
          ibsCbs: null,
          warnings: [],
        },
      ],
      totals: {
        vProd: '20.00',
        vTotTrib: '5.60',
        vTotTribPercent: '28.00',
        vCredICMSSN: '0.00',
        ibsCbs: null,
      },
      warnings: [],
    });
  });

  it('uses the item value after discount, freight, insurance and other for the rates', async () => {
    const result = await setup()([
      item({ discount: 5, freight: 2, insurance: 1, other: 2 }),
    ]);
    // base = 20 - 5 + 2 + 1 + 2 = 20.00 -> same as above; vProd stays the goods only.
    expect(result.items[0].vProd).toBe('20.00');
    expect(result.items[0].approximateTaxes?.total).toBe('5.60');
    const less = await setup()([item({ discount: 10 })]);
    expect(less.items[0].approximateTaxes?.total).toBe('2.80');
  });

  it('CSOSN 101 with the company rate (item origin and tax.origin both read)', async () => {
    const result = await setup({ settings: settings({ pCredSN: '1.2500' }) })([
      item({ origin: 1, tax: { csosn: '101' } }),
    ]);
    expect(result.items[0].icmsSn).toEqual({
      csosn: '101',
      pCredSN: '1.2500',
      vCredICMSSN: '0.25',
    });
    // origin 1 is imported: federal at 20% of 20.00.
    expect(result.items[0].approximateTaxes?.federal).toBe('4.00');
    expect(result.totals.vCredICMSSN).toBe('0.25');
  });

  describe('CSOSN 101 for a buyer that does not pay ICMS', () => {
    const run = (type: 'nfe' | 'nfce', indIeDest?: number, csosn = '101') =>
      new ProductCalculationService(
        {
          findById: jest.fn().mockResolvedValue({ addressState: 'SP' }),
        } as unknown as CompanyService,
        {
          find: jest.fn().mockResolvedValue(settings({ pCredSN: '1.2500' })),
        } as unknown as ICompanyNfeSettingsRepository,
        new ProductFiscalService(fixtureIbptTable()),
      ).calculate('t1', 'test', {
        companyId: 'c1',
        type,
        ...(indIeDest ? { recipient: { indIeDest } } : {}),
        items: [item({ tax: { csosn } })] as never,
      });

    it('warns on a NFC-e and on a NF-e to a non-contributor, never blocks', async () => {
      for (const result of [await run('nfce'), await run('nfe', 9)]) {
        expect(result.warnings).toEqual([
          expect.objectContaining({ code: 'CSOSN_101_NON_CONTRIBUTOR' }),
        ]);
        expect(result.totals.vCredICMSSN).toBe('0.25');
      }
    });

    it('does not warn for a contributor, an unknown recipient or another CSOSN', async () => {
      expect((await run('nfe', 1)).warnings).toEqual([]);
      expect((await run('nfe')).warnings).toEqual([]);
      expect((await run('nfce', undefined, '102')).warnings).toEqual([]);
    });
  });

  it('tax.origin wins over origin', async () => {
    const result = await setup()([item({ origin: 1, tax: { origin: 0 } })]);
    expect(result.items[0].approximateTaxes?.federal).toBe('2.00');
  });

  it('CSOSN 101 without any rate is a 422 on the field', async () => {
    await expect(
      setup()([item({ tax: { csosn: '101' } })]),
    ).rejects.toMatchObject({
      response: {
        code: 'NFE_VALIDATION_FAILED',
        details: [
          expect.objectContaining({
            field: 'items[0].tax.pCredSN',
            code: 'PCRED_SN_REQUIRED',
          }),
        ],
      },
    });
  });

  it('CSOSN 101 takes the rate of the item when the company has none', async () => {
    const result = await setup()([item({ tax: { csosn: '101', pCredSN: 3 } })]);
    expect(result.items[0].icmsSn.pCredSN).toBe('3.0000');
  });

  it('an NCM or CFOP with the wrong size is a 422 on the field, like the emission', async () => {
    await expect(
      setup()([item({ ncm: '123' }), item({ cfop: '51' })]),
    ).rejects.toMatchObject({
      response: {
        code: 'NFE_VALIDATION_FAILED',
        details: [
          expect.objectContaining({
            field: 'items[0].ncm',
            code: 'NCM_INVALID',
          }),
          expect.objectContaining({
            field: 'items[1].cfop',
            code: 'CFOP_INVALID',
          }),
        ],
      },
    });
  });

  it('an unsupported CSOSN is refused', async () => {
    await expect(
      setup()([item({ tax: { csosn: '900' } })]),
    ).rejects.toMatchObject({
      response: {
        details: [expect.objectContaining({ code: 'CSOSN_NOT_SUPPORTED' })],
      },
    });
  });

  describe('MEI (CRT 4), as the emission and the SEFAZ (rejection 782)', () => {
    const run = (
      type: 'nfe' | 'nfce' | undefined,
      csosn: string,
      stored: NfeSettings | null = settings({ crt: 4 }),
    ) =>
      new ProductCalculationService(
        {
          findById: jest.fn().mockResolvedValue({ addressState: 'SP' }),
          currentRegime: jest.fn().mockResolvedValue({ taxRegime: 'MEI' }),
        } as unknown as CompanyService,
        {
          find: jest.fn().mockResolvedValue(stored),
        } as unknown as ICompanyNfeSettingsRepository,
        new ProductFiscalService(fixtureIbptTable()),
      ).calculate('t1', 'test', {
        companyId: 'c1',
        ...(type ? { type } : {}),
        items: [item({ tax: { csosn } })] as never,
      });
    const refused = (code: string) => ({
      response: {
        details: [
          expect.objectContaining({ field: 'items[0].tax.csosn', code }),
        ],
      },
    });

    it('calculates NF-e 102 and 400 and NFC-e 102', async () => {
      for (const [type, csosn] of [
        ['nfe', '102'],
        ['nfe', '400'],
        [undefined, '400'],
        ['nfce', '102'],
      ] as const)
        await expect(run(type, csosn)).resolves.toMatchObject({
          items: [{ icmsSn: { csosn } }],
        });
    });

    it('refuses 101 and 500 on a NF-e, and 101, 400 and 500 on a NFC-e', async () => {
      for (const [type, csosn] of [
        ['nfe', '101'],
        ['nfe', '500'],
        ['nfce', '101'],
        ['nfce', '400'],
        ['nfce', '500'],
      ] as const)
        await expect(run(type, csosn)).rejects.toMatchObject(
          refused('CSOSN_INVALID_FOR_MEI'),
        );
    });

    it('a MEI company with no CRT stored (or no settings) takes CRT 4 from its regime', async () => {
      for (const stored of [settings({ crt: null }), null]) {
        await expect(run('nfce', '500', stored)).rejects.toMatchObject(
          refused('CSOSN_INVALID_FOR_MEI'),
        );
        // Not the missing credit rate: the MEI refusal comes first for CSOSN 101.
        await expect(run('nfe', '101', stored)).rejects.toMatchObject(
          refused('CSOSN_INVALID_FOR_MEI'),
        );
        await expect(run('nfe', '102', stored)).resolves.toMatchObject({
          items: [{ icmsSn: { csosn: '102' } }],
        });
      }
    });

    it('a Simples company with no CRT stored still takes CSOSN 101/500', async () => {
      await expect(
        setup({
          settings: settings({ crt: null }),
          regime: 'Simples Nacional',
        })([item({ tax: { csosn: '500' } })]),
      ).resolves.toBeDefined();
    });

    it('keeps CSOSN 300 as not supported', async () => {
      await expect(run('nfe', '300')).rejects.toMatchObject(
        refused('CSOSN_NOT_SUPPORTED'),
      );
    });
  });

  it('an NCM that is not in the table: warning on the item, no vTotTrib, no rate guessed', async () => {
    const result = await setup()([item(), item({ ncm: '99999999' })]);
    expect(result.items[1]).toMatchObject({
      vTotTrib: null,
      approximateTaxes: null,
      warnings: [expect.objectContaining({ code: 'IBPT_NCM_NOT_FOUND' })],
    });
    // The total is the sum of the items that have one.
    expect(result.totals.vTotTrib).toBe('5.60');
  });

  it('a UF with no table: warnings, totals without vTotTrib', async () => {
    const result = await setup({ state: 'RJ' })([item()]);
    expect(result.items[0].warnings[0].code).toBe('IBPT_TABLE_UNAVAILABLE');
    expect(result.totals.vTotTrib).toBeNull();
  });

  it('works for a company that has no NF-e settings yet (a preview), with the defaults', async () => {
    const result = await setup({ settings: null })([item()]);
    expect(result.items[0].vTotTrib).toBe('5.60');
  });

  it('refuses a company whose regime is not Simples or MEI', async () => {
    await expect(
      setup({ settings: settings({ crt: 3 as never }) })([item()]),
    ).rejects.toMatchObject({
      response: {
        details: [
          expect.objectContaining({ code: 'PRODUCT_REGIME_UNSUPPORTED' }),
        ],
      },
    });
  });

  it('asks for the company address when it has no valid UF', async () => {
    await expect(setup({ state: null })([item()])).rejects.toMatchObject({
      response: { code: 'COMPANY_NFE_INCOMPLETE' },
    });
  });
});
