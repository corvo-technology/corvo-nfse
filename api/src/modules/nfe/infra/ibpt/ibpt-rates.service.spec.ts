import type { IbptLookupResult } from '../../domain/fiscal/ibpt.port';
import type {
  IbptApiClient,
  IbptApiRate,
  IbptApiResult,
} from './ibpt-api.client';
import type { IbptRateCache } from './ibpt-rate-cache';
import { IbptRatesService } from './ibpt-rates.service';
import type { IbptTable } from './ibpt-table';

const rate = (validTo: string, version = 'API.1'): IbptApiRate => ({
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

const found = (validTo: string, version = 'FILE.1'): IbptLookupResult => ({
  status: 'found',
  version,
  validTo,
  rates: rate(validTo).rates,
});

const FUTURE = '2999-12-31';
const PAST = '2000-01-01';

function build(opts: {
  local: IbptLookupResult;
  enabled?: boolean;
  cached?: IbptApiRate | null;
  api?: IbptApiResult;
}) {
  const table = { lookup: jest.fn().mockResolvedValue(opts.local) };
  const api = {
    enabled: opts.enabled ?? true,
    fetch: jest.fn().mockResolvedValue(opts.api ?? { status: 'error' }),
  };
  const cache = {
    get: jest.fn().mockResolvedValue(opts.cached ?? null),
    upsert: jest.fn().mockResolvedValue(undefined),
  };
  const service = new IbptRatesService(
    table as unknown as IbptTable,
    api as unknown as IbptApiClient,
    cache as unknown as IbptRateCache,
  );
  return { service, table, api, cache };
}

describe('IbptRatesService', () => {
  it('without the env keeps the old behaviour: only the local table, no cache, no API', async () => {
    const { service, api, cache } = build({
      local: { status: 'unavailable' },
      enabled: false,
    });
    expect(await service.lookup('SP', '22030000')).toEqual({
      status: 'unavailable',
    });
    expect(api.fetch).not.toHaveBeenCalled();
    expect(cache.get).not.toHaveBeenCalled();
  });

  it('uses a valid local table first', async () => {
    const { service, api, cache } = build({ local: found(FUTURE) });
    expect((await service.lookup('SP', '22030000')).status).toBe('found');
    expect(api.fetch).not.toHaveBeenCalled();
    expect(cache.get).not.toHaveBeenCalled();
  });

  it('uses the valid cache row without calling the API', async () => {
    const { service, api } = build({
      local: { status: 'unavailable' },
      cached: rate(FUTURE, 'CACHE.1'),
    });
    expect(await service.lookup('sp', '22030000')).toMatchObject({
      status: 'found',
      version: 'CACHE.1',
    });
    expect(api.fetch).not.toHaveBeenCalled();
  });

  it('fetches from the API on a miss, stores it and answers it', async () => {
    const { service, api, cache } = build({
      local: { status: 'unavailable' },
      api: { status: 'found', rate: rate(FUTURE, 'API.9') },
    });
    expect(await service.lookup('SP', '22030000')).toMatchObject({
      status: 'found',
      version: 'API.9',
      validTo: FUTURE,
      rates: { nationalFederal: '14.07', state: '22.00' },
    });
    expect(api.fetch).toHaveBeenCalledWith('SP', '22030000');
    expect(cache.upsert).toHaveBeenCalledWith(
      'SP',
      '22030000',
      expect.anything(),
    );
  });

  it('refetches when the cache row expired and replaces it', async () => {
    const { service, api, cache } = build({
      local: { status: 'unavailable' },
      cached: rate(PAST, 'OLD'),
      api: { status: 'found', rate: rate(FUTURE, 'NEW') },
    });
    expect(await service.lookup('SP', '22030000')).toMatchObject({
      version: 'NEW',
    });
    expect(api.fetch).toHaveBeenCalledTimes(1);
    expect(cache.upsert).toHaveBeenCalledTimes(1);
  });

  it('keeps the expired semantics when the API fails and only an expired row exists', async () => {
    const { service } = build({
      local: { status: 'unavailable' },
      cached: rate(PAST, 'OLD'),
      api: { status: 'error' },
    });
    expect(await service.lookup('SP', '22030000')).toMatchObject({
      status: 'found',
      version: 'OLD',
      validTo: PAST,
    });
  });

  it('prefers the freshest expired rate between the file and the cache', async () => {
    const { service } = build({
      local: found('2001-06-30', 'FILE'),
      cached: rate('2002-06-30', 'CACHE'),
    });
    expect(await service.lookup('SP', '22030000')).toMatchObject({
      version: 'CACHE',
    });
  });

  it('answers the old warnings when the API fails and nothing is stored', async () => {
    const { service } = build({ local: { status: 'unavailable' } });
    expect(await service.lookup('SP', '22030000')).toEqual({
      status: 'unavailable',
    });
  });

  it('answers ncm_not_found when the API does not know the NCM', async () => {
    const { service } = build({
      local: { status: 'unavailable' },
      api: { status: 'not_found' },
    });
    expect((await service.lookup('SP', '99999999')).status).toBe(
      'ncm_not_found',
    );
  });

  it('does not ask the API again right after a failure, and shares a request in flight', async () => {
    const { service, api } = build({ local: { status: 'unavailable' } });
    await Promise.all([
      service.lookup('SP', '22030000'),
      service.lookup('SP', '22030000'),
    ]);
    await service.lookup('SP', '22030000');
    expect(api.fetch).toHaveBeenCalledTimes(1);
  });

  it('still answers the fetched rate when the cache cannot be written', async () => {
    const { service, cache } = build({
      local: { status: 'unavailable' },
      api: { status: 'found', rate: rate(FUTURE, 'API.2') },
    });
    cache.upsert.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await service.lookup('SP', '22030000')).toMatchObject({
      version: 'API.2',
    });
  });
});
