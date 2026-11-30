import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { REQUIRED_TENANT_PERMISSION } from '@/modules/auth/require-permission.decorator';
import {
  MeiLimitController,
  MeiLimitQuery,
  SetMeiManualRevenueDto,
} from './mei-limit.controller';

const ID = '5d0c8a52-2f4b-4c1b-8d0d-0d6c1a9e1b02';
const req = {
  authContext: {
    activeTenantId: 'tenant-1',
    executionEnvironment: 'live',
    scope: 'live',
  },
} as never;

describe('MeiLimitController', () => {
  const status = jest.fn();
  const setManualRevenue = jest.fn();
  const controller = new MeiLimitController({
    status,
    setManualRevenue,
  } as never);

  beforeEach(() => jest.resetAllMocks());

  it('GET answers the figures of the year in the data envelope', async () => {
    status.mockResolvedValue({ applicable: true, year: 2026 });
    const result = await controller.get(ID, { year: 2026 }, req);
    expect(result).toEqual({ data: { applicable: true, year: 2026 } });
    expect(status).toHaveBeenCalledWith(
      'tenant-1',
      expect.anything(),
      ID,
      2026,
    );
  });

  it('GET reads the year of the query string as a number', async () => {
    status.mockResolvedValue({ applicable: false, year: 2026 });
    await controller.get(ID, { year: '2026' as unknown as number }, req);
    expect(status).toHaveBeenCalledWith(
      'tenant-1',
      expect.anything(),
      ID,
      2026,
    );
  });

  it('PUT saves the manual revenue and answers the new figures', async () => {
    setManualRevenue.mockResolvedValue({ applicable: true, year: 2026 });
    const result = await controller.setManualRevenue(
      ID,
      { year: 2026, amount: 10.5 },
      req,
    );
    expect(result).toEqual({ data: { applicable: true, year: 2026 } });
    expect(setManualRevenue).toHaveBeenCalledWith(
      'tenant-1',
      expect.anything(),
      ID,
      2026,
      10.5,
    );
  });

  it('uses the permissions of the other company routes: view to read, manage to write', () => {
    const permission = (name: keyof MeiLimitController) =>
      Reflect.getMetadata(
        REQUIRED_TENANT_PERMISSION,
        MeiLimitController.prototype[name],
      ) as unknown;
    expect(permission('get')).toBe('nfse.companies.view');
    expect(permission('setManualRevenue')).toBe('nfse.companies.manage');
  });

  it('validates the year and the amount', async () => {
    const body = (value: object) =>
      validate(plainToInstance(SetMeiManualRevenueDto, value));
    expect(await body({ year: 2026, amount: 100.25 })).toHaveLength(0);
    expect(await body({ year: 2026, amount: -1 })).not.toHaveLength(0);
    expect(await body({ year: 2026, amount: 10.123 })).not.toHaveLength(0);
    expect(await body({ year: 1999, amount: 1 })).not.toHaveLength(0);
    expect(
      await validate(plainToInstance(MeiLimitQuery, { year: '2026' })),
    ).toHaveLength(0);
    expect(
      await validate(plainToInstance(MeiLimitQuery, { year: 'abc' })),
    ).not.toHaveLength(0);
  });
});
