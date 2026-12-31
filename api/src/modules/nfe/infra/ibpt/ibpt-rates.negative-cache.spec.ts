import { Logger } from '@nestjs/common';
import { initialProductContext } from '../../domain/fiscal/product-fiscal';
import { IbptApproximateTaxesStep } from '../../application/fiscal/steps/ibpt-approximate-taxes.step';
import type {
  IbptApiClient,
  IbptApiRate,
  IbptApiResult,
} from './ibpt-api.client';
import type { IbptRateCache } from './ibpt-rate-cache';
import { IbptRatesService, saoPauloToday } from './ibpt-rates.service';
import type { IbptTable } from './ibpt-table';

const NCM = '22030000';
const MIN = 60_000;
const T0 = new Date('2027-01-01T00:00:00-03:00').getTime();

const rate = (validTo: string, version: string): IbptApiRate => ({
  rates: {
    nationalFederal: '14.07',
    importedFederal: '18.58',
    state: '22.00',
    municipal: '0.00',
  },
  version,
  validFrom: '2026-01-01',
  validTo,
  key: null,
  source: null,
});

const EXPIRED: IbptApiResult = {
  status: 'found',
  rate: rate('2026-12-31', 'TEST.2026'),
};
const VALID: IbptApiResult = {
  status: 'found',
  rate: rate('2027-03-31', 'TEST.2027'),
};

describe('IbptRatesService negative memory for an expired table', () => {
  let next: IbptApiResult;
  let store: Map<string, IbptApiRate>;
  let api: { enabled: boolean; fetch: jest.Mock };
  let cache: { get: jest.Mock; upsert: jest.Mock };
  let service: IbptRatesService;

  const at = (ms: number) => jest.setSystemTime(new Date(T0 + ms));

  beforeEach(() => {
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date('2026-12-31T23:59:00-03:00'));
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    next = EXPIRED;
    store = new Map();
    api = { enabled: true, fetch: jest.fn(async () => next) };
    cache = {
      get: jest.fn(
        async (uf: string, ncm: string) => store.get(`${uf}:${ncm}`) ?? null,
      ),
      upsert: jest.fn(async (uf: string, ncm: string, r: IbptApiRate) => {
        store.set(`${uf}:${ncm}`, r);
      }),
    };
    service = new IbptRatesService(
      {
        lookup: jest.fn().mockResolvedValue({ status: 'unavailable' }),
      } as unknown as IbptTable,
      api as unknown as IbptApiClient,
      cache as unknown as IbptRateCache,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const calculate = () =>
    new IbptApproximateTaxesStep(service).run(
      initialProductContext({
        uf: 'SP',
        crt: 1,
        issueDate: saoPauloToday(),
        ibsCbsRequired: false,
        companyPCredSN: null,
        items: [
          {
            nItem: 1,
            ncm: NCM,
            origin: 0,
            csosn: '102',
            baseCents: 10000,
            overrides: {},
          },
        ],
      }),
    );

  it('at 23:59 BRT on 31/12 the table is still valid; at midnight it expires', async () => {
    const before = await calculate();
    expect(before.warnings).toEqual([]);
    expect(api.fetch).toHaveBeenCalledTimes(1);
    await calculate();
    expect(api.fetch).toHaveBeenCalledTimes(1);

    at(0);
    const after = await calculate();
    expect(api.fetch).toHaveBeenCalledTimes(2);
    expect(after.calc).toEqual(before.calc);
    expect(after.warnings).toEqual([
      expect.objectContaining({ code: 'IBPT_TABLE_EXPIRED' }),
    ]);
  });

  it('repeats the same result and warning for 10 minutes, then asks again', async () => {
    at(0);
    const first = await calculate();
    const firstLookup = await service.lookup('SP', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(store.get(`SP:${NCM}`)?.version).toBe('TEST.2026');

    for (const t of [1, MIN, 5 * MIN, 10 * MIN - 1]) {
      at(t);
      expect(await calculate()).toEqual(first);
      expect(await service.lookup('sp', NCM)).toEqual(firstLookup);
    }
    expect(api.fetch).toHaveBeenCalledTimes(1);

    at(10 * MIN);
    expect(await calculate()).toEqual(first);
    expect(api.fetch).toHaveBeenCalledTimes(2);
    // The window is not extended by calls inside it: the new one ends at 20 min exactly.
    at(20 * MIN - 1);
    await calculate();
    expect(api.fetch).toHaveBeenCalledTimes(2);
    at(20 * MIN);
    await calculate();
    expect(api.fetch).toHaveBeenCalledTimes(3);
  });

  it('a valid answer is cached and clears the memory', async () => {
    at(0);
    await calculate();
    at(10 * MIN);
    next = VALID;
    expect((await calculate()).warnings).toEqual([]);
    expect(store.get(`SP:${NCM}`)?.version).toBe('TEST.2027');
    expect(api.fetch).toHaveBeenCalledTimes(2);
    // Cache lost: the memory is gone too, so the API is asked again.
    store.clear();
    next = EXPIRED;
    await calculate();
    expect(api.fetch).toHaveBeenCalledTimes(3);
  });

  it('a forced refresh inside the window ignores the memory and follows the answer', async () => {
    at(0);
    await service.lookup('SP', NCM);
    at(MIN);
    next = VALID;
    expect((await service.refresh('SP', NCM)).status).toBe('found');
    expect(api.fetch).toHaveBeenCalledTimes(2);
    expect(store.get(`SP:${NCM}`)?.version).toBe('TEST.2027');
    expect((await calculate()).warnings).toEqual([]);
    expect(api.fetch).toHaveBeenCalledTimes(2);

    // A refresh that is still expired opens a new window from that moment.
    store.clear();
    next = EXPIRED;
    at(2 * MIN);
    await service.refresh('SP', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(3);
    at(12 * MIN - 1);
    await service.lookup('SP', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(3);
    at(12 * MIN);
    await service.lookup('SP', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(4);
  });

  it('keeps UF and NCM isolated', async () => {
    at(0);
    await service.lookup('SP', NCM);
    await service.lookup('sp', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(1);
    await service.lookup('RJ', NCM);
    await service.lookup('SP', '61091000');
    expect(api.fetch).toHaveBeenCalledTimes(3);
  });

  it('still answers when the cache cannot be read or written', async () => {
    at(0);
    cache.get.mockRejectedValue(new Error('db down'));
    cache.upsert.mockRejectedValue(new Error('db down'));
    const first = await service.lookup('SP', NCM);
    expect(first).toMatchObject({ status: 'found', version: 'TEST.2026' });
    expect(await service.lookup('SP', NCM)).toEqual(first);
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it('a valid cache row written elsewhere wins during the window', async () => {
    at(0);
    await service.lookup('SP', NCM);
    store.set(`SP:${NCM}`, rate('2027-03-31', 'TEST.2027'));
    expect(await service.lookup('SP', NCM)).toMatchObject({
      version: 'TEST.2027',
    });
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['timeout', { status: 'error' }],
    ['empty', { status: 'not_found' }],
  ] as const)('keeps the 10-minute memory for %s', async (_name, result) => {
    at(0);
    next = result;
    await service.lookup('SP', NCM);
    at(10 * MIN - 1);
    await service.lookup('SP', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(1);
    at(10 * MIN);
    await service.lookup('SP', NCM);
    expect(api.fetch).toHaveBeenCalledTimes(2);
  });

  it('shares a request in flight', async () => {
    at(0);
    const results = await Promise.all([
      service.lookup('SP', NCM),
      service.lookup('SP', NCM),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });
});
