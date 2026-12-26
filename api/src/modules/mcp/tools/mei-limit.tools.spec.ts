import 'reflect-metadata';
import {
  createMeiLimitGetHandler,
  createMeiManualRevenueHandler,
  MEI_LIMIT_GET_TOOL,
  MEI_LIMIT_SET_MANUAL_REVENUE_TOOL,
} from './mei-limit.tools';

const ctx = {
  activeTenantId: 'tenant-1',
  tenantId: 'tenant-1',
  executionEnvironment: 'live',
} as never;
const COMPANY_ID = '5d0c8a52-2f4b-4c1b-8d0d-0d6c1a9e1b02';

describe('mei_limit tools', () => {
  const findById = jest.fn();
  const findByTaxId = jest.fn();
  const status = jest.fn();
  const setManualRevenue = jest.fn();
  const companies = { findById, findByTaxId };

  beforeEach(() => {
    jest.resetAllMocks();
    findById.mockResolvedValue({ id: COMPANY_ID });
    findByTaxId.mockResolvedValue({ id: COMPANY_ID });
    status.mockResolvedValue({ applicable: true, year: 2026 });
    setManualRevenue.mockResolvedValue({ applicable: true, year: 2026 });
  });

  it('declares its names and what it needs', () => {
    expect(MEI_LIMIT_GET_TOOL.name).toBe('mei_limit_get');
    expect(MEI_LIMIT_SET_MANUAL_REVENUE_TOOL.name).toBe(
      'mei_limit_set_manual_revenue',
    );
    expect(MEI_LIMIT_SET_MANUAL_REVENUE_TOOL.inputSchema.required).toEqual([
      'year',
      'amount',
    ]);
  });

  it('mei_limit_get reads the limit of the company found by CNPJ, for a year', async () => {
    const result = await createMeiLimitGetHandler(companies, { status })(
      { tax_id: '11222333000181', year: 2026 },
      ctx,
    );
    expect(findByTaxId).toHaveBeenCalledWith(
      '11222333000181',
      'tenant-1',
      'live',
    );
    expect(status).toHaveBeenCalledWith('tenant-1', 'live', COMPANY_ID, 2026);
    expect(result).toEqual({ applicable: true, year: 2026 });
  });

  it('mei_limit_get uses the current year when none is given, and needs a company', async () => {
    const handler = createMeiLimitGetHandler(companies, { status });
    await handler({ company_id: COMPANY_ID }, ctx);
    expect(status).toHaveBeenCalledWith(
      'tenant-1',
      'live',
      COMPANY_ID,
      undefined,
    );
    await expect(handler({}, ctx)).rejects.toThrow();
  });

  it('mei_limit_set_manual_revenue sets what was billed outside Corvo', async () => {
    await createMeiLimitGetHandler(companies, { status })(
      { company_id: COMPANY_ID },
      ctx,
    );
    await createMeiManualRevenueHandler(companies, { setManualRevenue })(
      { company_id: COMPANY_ID, year: 2026, amount: 1500.5 },
      ctx,
    );
    expect(setManualRevenue).toHaveBeenCalledWith(
      'tenant-1',
      'live',
      COMPANY_ID,
      2026,
      1500.5,
    );
  });

  it('mei_limit_set_manual_revenue refuses a negative amount or a missing year', async () => {
    const handler = createMeiManualRevenueHandler(companies, {
      setManualRevenue,
    });
    await expect(
      handler({ company_id: COMPANY_ID, year: 2026, amount: -1 }, ctx),
    ).rejects.toThrow();
    await expect(
      handler({ company_id: COMPANY_ID, amount: 10 }, ctx),
    ).rejects.toThrow();
    expect(setManualRevenue).not.toHaveBeenCalled();
  });
});
