import {
  initialProductContext,
  ProductFiscalPipeline,
  type ProductFiscalContext,
  type ProductFiscalItem,
} from '../../../domain/fiscal/product-fiscal';
import {
  fixtureIbptTable,
  IBPT_FIXTURE_SP,
} from '../../../testing/ibpt-fixture';
import { CompanySimplesProfileStep } from './company-simples-profile.step';
import { IbptApproximateTaxesStep } from './ibpt-approximate-taxes.step';
import { IbsCbsStep } from './ibs-cbs.step';
import { IcmsSnStep } from './icms-sn.step';
import { ProductTotalsStep } from './product-totals.step';

const item = (
  overrides: Partial<ProductFiscalItem> = {},
): ProductFiscalItem => ({
  nItem: 1,
  ncm: '61091000',
  origin: 0,
  csosn: '102',
  baseCents: 2000,
  overrides: {},
  ...overrides,
});

const context = (
  items: ProductFiscalItem[],
  extra: Partial<ProductFiscalContext> = {},
): ProductFiscalContext => ({
  ...initialProductContext({
    uf: 'SP',
    crt: 1,
    issueDate: '2026-11-28',
    ibsCbsRequired: false,
    companyPCredSN: null,
    items,
  }),
  ...extra,
});

describe('CompanySimplesProfileStep', () => {
  const step = new CompanySimplesProfileStep();

  it.each([1, 4, null])('lets CRT %s through', async (crt) => {
    const out = await step.run({ ...context([item()]), crt });
    expect(out.issues).toEqual([]);
  });

  it('refuses a regime that is not Simples or MEI', async () => {
    const out = await step.run({ ...context([item()]), crt: 3 });
    expect(out.issues).toEqual([
      expect.objectContaining({ code: 'PRODUCT_REGIME_UNSUPPORTED' }),
    ]);
  });
});

describe('IbptApproximateTaxesStep', () => {
  const step = new IbptApproximateTaxesStep(fixtureIbptTable());

  it('rounds each tax half up to the cent and sums them', async () => {
    // 33.33 x 10% = 3.333 -> 3.33; x 18% = 5.9994 -> 6.00; total 9.33.
    const out = await step.run(context([item({ baseCents: 3333 })]));
    expect(out.calc[0].approximateTaxes).toEqual({
      federal: '3.33',
      state: '6.00',
      municipal: '0.00',
      total: '9.33',
      percent: '27.99',
      source: 'IBPT',
      version: 'TEST.1',
      validTo: '2026-12-31',
    });
    expect(out.calc[0].vTotTrib).toBe('9.33');
  });

  it('rounds exactly half up (0.005 goes to 0.01)', async () => {
    // 0.50 x 1% = 0.005 -> 0.01 (municipal rate of 21069090 is 1%).
    const out = await step.run(
      context([item({ ncm: '21069090', baseCents: 50 })]),
    );
    expect(out.calc[0].approximateTaxes?.municipal).toBe('0.01');
  });

  it('uses the imported federal rate for foreign origins and the national one otherwise', async () => {
    const national = await step.run(context([item({ origin: 0 })]));
    const imported = await step.run(context([item({ origin: 2 })]));
    expect(national.calc[0].approximateTaxes?.federal).toBe('2.00');
    expect(imported.calc[0].approximateTaxes?.federal).toBe('4.00');
    const origin4 = await step.run(context([item({ origin: 4 })]));
    expect(origin4.calc[0].approximateTaxes?.federal).toBe('2.00');
  });

  it('ignores the rows with an ex and the rows that are not goods', async () => {
    const out = await step.run(context([item({ ncm: '01012100' })]));
    expect(out.calc[0].approximateTaxes).toBeNull();
    expect(out.warnings).toEqual([
      expect.objectContaining({ code: 'IBPT_NCM_NOT_FOUND', nItem: 1 }),
    ]);
  });

  it('never guesses: an NCM that is not in the table has no vTotTrib', async () => {
    const out = await step.run(context([item({ ncm: '99999999' })]));
    expect(out.calc[0]).toMatchObject({
      approximateTaxes: null,
      vTotTrib: null,
    });
    expect(out.warnings).toEqual([
      expect.objectContaining({ code: 'IBPT_NCM_NOT_FOUND', nItem: 1 }),
    ]);
  });

  it('warns that there is no table for a UF that has none', async () => {
    const out = await step.run(context([item()], { uf: 'RJ' }));
    expect(out.calc[0].vTotTrib).toBeNull();
    expect(out.warnings).toEqual([
      expect.objectContaining({ code: 'IBPT_TABLE_UNAVAILABLE' }),
    ]);
  });

  it('keeps using an expired table and says so once', async () => {
    const out = await step.run(
      context([item(), item({ nItem: 2 })], { issueDate: '2027-01-02' }),
    );
    expect(out.calc[0].vTotTrib).toBe('5.60');
    expect(out.warnings.map((w) => w.code)).toEqual(['IBPT_TABLE_EXPIRED']);
    expect(IBPT_FIXTURE_SP.validTo).toBe('2026-12-31');
  });

  it('lets a vTotTrib sent by the customer win, with or without the table', async () => {
    const out = await step.run(
      context([
        item({ overrides: { vTotTrib: 123 } }),
        item({ nItem: 2, ncm: '99999999', overrides: { vTotTrib: 77 } }),
      ]),
    );
    expect(out.calc.map((c) => c.vTotTrib)).toEqual(['1.23', '0.77']);
    expect(out.calc[0].approximateTaxes?.total).toBe('5.60');
  });

  it('gives zeros for an item with no value', async () => {
    const out = await step.run(context([item({ baseCents: 0 })]));
    expect(out.calc[0].approximateTaxes).toMatchObject({
      total: '0.00',
      percent: '0.00',
    });
  });

  describe('operator alerts (logs only; the result and the warnings do not change)', () => {
    const logger = () => ({ warn: jest.fn<void, [string]>() });

    it('one aggregated warn per note when the source gave nothing, not one per item', async () => {
      const log = logger();
      const input = () =>
        context([
          item({ ncm: '99999999' }),
          item({ nItem: 2, ncm: '88888888' }),
        ]);
      const other = await new IbptApproximateTaxesStep(
        fixtureIbptTable(),
        logger(),
      ).run(input());
      const out = await new IbptApproximateTaxesStep(
        fixtureIbptTable(),
        log,
      ).run(input());
      expect(out).toEqual(other);
      expect(out.warnings.map((w) => w.code)).toEqual([
        'IBPT_NCM_NOT_FOUND',
        'IBPT_NCM_NOT_FOUND',
      ]);
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn.mock.calls[0][0]).toContain('no rate for 2 of 2 items');
      expect(log.warn.mock.calls[0][0]).toContain('UF SP');
    });

    it('warns when there is no table or API answer for the UF', async () => {
      const log = logger();
      await new IbptApproximateTaxesStep(fixtureIbptTable(), log).run(
        context([item()], { uf: 'RJ' }),
      );
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn.mock.calls[0][0]).toContain('UF RJ');
    });

    it('warns when the rate is expired, once per note, naming the version and date', async () => {
      const log = logger();
      const out = await new IbptApproximateTaxesStep(
        fixtureIbptTable(),
        log,
      ).run(context([item(), item({ nItem: 2 })], { issueDate: '2027-01-02' }));
      expect(out.calc[0].vTotTrib).toBe('5.60');
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn.mock.calls[0][0]).toContain('expired for 2 of 2 items');
      expect(log.warn.mock.calls[0][0]).toContain(
        'version TEST.1, expired on 2026-12-31',
      );
    });

    it('stays quiet when the rate is valid', async () => {
      const log = logger();
      await new IbptApproximateTaxesStep(fixtureIbptTable(), log).run(
        context([item()]),
      );
      expect(log.warn).not.toHaveBeenCalled();
    });

    it('does not repeat the same alert for 10 minutes, then alerts again', async () => {
      jest.useFakeTimers({ now: new Date('2026-11-28T12:00:00Z') });
      try {
        const log = logger();
        const step2 = new IbptApproximateTaxesStep(fixtureIbptTable(), log);
        const bad = () => context([item({ ncm: '99999999' })]);
        await step2.run(bad());
        await step2.run(bad());
        expect(log.warn).toHaveBeenCalledTimes(1);
        jest.setSystemTime(new Date('2026-11-28T12:10:01Z'));
        await step2.run(bad());
        expect(log.warn).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});

describe('IcmsSnStep', () => {
  const step = new IcmsSnStep();

  it('CSOSN 101: credit is the value of the operation times pCredSN, rounded half up', async () => {
    // 20.00 x 1.2500% = 0.25
    const out = await step.run(
      context([item({ csosn: '101' })], { companyPCredSN: '1.25' }),
    );
    expect(out.calc[0]).toMatchObject({
      pCredSN: '1.2500',
      vCredICMSSN: '0.25',
    });
    // 0.50 x 1.0100% = 0.00505 -> 0.01 (half up)
    const tiny = await step.run(
      context([item({ csosn: '101', baseCents: 50 })], {
        companyPCredSN: '1.0100',
      }),
    );
    expect(tiny.calc[0].vCredICMSSN).toBe('0.01');
  });

  it('CSOSN 101: the rate and the value sent by the customer win', async () => {
    const out = await step.run(
      context(
        [
          item({
            csosn: '101',
            overrides: { pCredSN: '2.0000', vCredICMSSN: 99 },
          }),
        ],
        { companyPCredSN: '1.25' },
      ),
    );
    expect(out.calc[0]).toMatchObject({
      pCredSN: '2.0000',
      vCredICMSSN: '0.99',
    });
  });

  it('CSOSN 101 with no rate anywhere is an issue on the item', async () => {
    const out = await step.run(
      context([item(), item({ nItem: 2, csosn: '101' })]),
    );
    expect(out.issues).toEqual([
      {
        field: 'items[1].tax.pCredSN',
        code: 'PCRED_SN_REQUIRED',
        message: expect.stringContaining('pCredSN') as string,
      },
    ]);
  });

  it('CSOSN 500: only what the customer sent goes on; nothing is invented', async () => {
    const none = await step.run(context([item({ csosn: '500' })]));
    expect(none.calc[0].icms500).toBeNull();
    const sent = await step.run(
      context([
        item({
          csosn: '500',
          overrides: {
            icms500: { vBCSTRet: '10.00', pST: '18.0000', vICMSSTRet: '1.80' },
          },
        }),
      ]),
    );
    expect(sent.calc[0].icms500).toEqual({
      vBCSTRet: '10.00',
      pST: '18.0000',
      vICMSSTRet: '1.80',
    });
  });

  it('CSOSN 500 with only part of the group is an issue', async () => {
    const out = await step.run(
      context([
        item({ csosn: '500', overrides: { icms500: { vBCSTRet: '10.00' } } }),
      ]),
    );
    expect(out.issues).toEqual([
      expect.objectContaining({ code: 'ICMS_500_INCOMPLETE' }),
    ]);
  });

  it('CSOSN 102 and 400 are left alone', async () => {
    const out = await step.run(
      context([item(), item({ nItem: 2, csosn: '400' })], {
        companyPCredSN: '3',
      }),
    );
    expect(out.calc.every((c) => c.pCredSN === null)).toBe(true);
  });
});

describe('IbsCbsStep', () => {
  it('has nothing to do while the NF-e does not require the group', async () => {
    const out = await new IbsCbsStep().run(context([item()]));
    expect(out.warnings).toEqual([]);
    expect(out.ibsCbs).toEqual([null]);
  });

  it('says it is not supported when the date requires the group', async () => {
    const out = await new IbsCbsStep().run(
      context([item()], { ibsCbsRequired: true }),
    );
    expect(out.warnings).toEqual([
      expect.objectContaining({ code: 'IBS_CBS_NOT_SUPPORTED' }),
    ]);
  });
});

describe('ProductTotalsStep', () => {
  it('sums the items already rounded and gives the percent over their value', async () => {
    const pipeline = new ProductFiscalPipeline([
      new IbptApproximateTaxesStep(fixtureIbptTable()),
      new IcmsSnStep(),
      new ProductTotalsStep(),
    ]);
    const out = await pipeline.execute(
      context(
        [
          item({ baseCents: 3333, csosn: '101' }),
          item({ nItem: 2, baseCents: 1000, csosn: '101' }),
          item({ nItem: 3, ncm: '99999999', baseCents: 500 }),
        ],
        { companyPCredSN: '1.25' },
      ),
    );
    // item 1: 9.33; item 2: 1.00 + 1.80 = 2.80; item 3 has no rate.
    expect(out.totals).toEqual({
      vTotTrib: 1213,
      vTotTribPercent: '27.99',
      // 33.33 x 1.25% = 0.4166 -> 0.42; 10.00 x 1.25% = 0.125 -> 0.13.
      vCredICMSSN: 55,
      ibsCbs: null,
    });
  });

  it('has no vTotTrib total when no item has one', async () => {
    const out = await new ProductTotalsStep().run(context([item()]));
    expect(out.totals).toMatchObject({ vTotTrib: null, vTotTribPercent: null });
  });
});

describe('ProductFiscalPipeline', () => {
  it('stops at the first step that leaves an issue', async () => {
    const ran: string[] = [];
    const spy = (name: string, issue = false) => ({
      name,
      run: (c: ProductFiscalContext) => {
        ran.push(name);
        return Promise.resolve(
          issue
            ? { ...c, issues: [{ field: 'x', code: 'X', message: 'x' }] }
            : c,
        );
      },
    });
    await new ProductFiscalPipeline([
      spy('a'),
      spy('b', true),
      spy('c'),
    ]).execute(context([item()]));
    expect(ran).toEqual(['a', 'b']);
  });

  it('refuses two steps with the same name', () => {
    expect(
      () => new ProductFiscalPipeline([new IcmsSnStep(), new IcmsSnStep()]),
    ).toThrow('Duplicate');
  });
});
