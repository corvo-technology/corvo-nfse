import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { IbptApiClient } from '../infra/ibpt/ibpt-api.client';
import type { IbptRateCache } from '../infra/ibpt/ibpt-rate-cache';
import { IbptRatesService } from '../infra/ibpt/ibpt-rates.service';
import type { IbptTable } from '../infra/ibpt/ibpt-table';
import { NfeIbptRefreshScheduler } from './nfe-ibpt-refresh.scheduler';

function build(
  enabled: boolean,
  due: { uf: string; ncm: string }[],
  validity = { expired: 0, expiringSoon: 0 },
) {
  const cache = {
    listEndingBy: jest.fn().mockResolvedValue(due),
    countValidity: jest.fn().mockResolvedValue(validity),
  };
  const rates = { refresh: jest.fn() };
  const scheduler = new NfeIbptRefreshScheduler(
    { enabled } as unknown as IbptApiClient,
    cache as unknown as IbptRateCache,
    rates as unknown as IbptRatesService,
  );
  return { scheduler, cache, rates };
}

describe('NfeIbptRefreshScheduler', () => {
  it('does nothing without the IBPT credentials', async () => {
    const { scheduler, cache } = build(false, []);
    await scheduler.run();
    expect(cache.listEndingBy).not.toHaveBeenCalled();
  });

  it('refreshes rows ending within 7 days, in order, asking the cache for the right limit', async () => {
    const { scheduler, cache, rates } = build(true, [
      { uf: 'SP', ncm: '22030000' },
      { uf: 'RJ', ncm: '61091000' },
    ]);
    rates.refresh.mockResolvedValue({ status: 'not_found' });
    await scheduler.run(new Date('2026-12-26T12:00:00Z'), 0);
    expect(cache.listEndingBy).toHaveBeenCalledWith('2027-01-02');
    expect(rates.refresh.mock.calls).toEqual([
      ['SP', '22030000'],
      ['RJ', '61091000'],
    ]);
  });

  it('stops after three failures in a row', async () => {
    const { scheduler, rates } = build(
      true,
      ['1', '2', '3', '4', '5'].map((n) => ({ uf: 'SP', ncm: `0000000${n}` })),
    );
    rates.refresh.mockResolvedValue({ status: 'error' });
    await scheduler.run(new Date(), 0);
    expect(rates.refresh).toHaveBeenCalledTimes(3);
  });

  describe('alerts about stale data', () => {
    const TOKEN = 'token-ficticio-0000';
    const CNPJ = '00000000000191';
    let warns: string[];
    let others: string[];
    let fetchMock: jest.SpyInstance;

    beforeEach(() => {
      warns = [];
      others = [];
      jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation((...a: unknown[]) => {
          warns.push(a.map(String).join(' '));
        });
      for (const level of ['log', 'error'] as const)
        jest
          .spyOn(Logger.prototype, level)
          .mockImplementation((...a: unknown[]) => {
            others.push(a.map(String).join(' '));
          });
      fetchMock = jest.spyOn(global, 'fetch');
    });
    afterEach(() => jest.restoreAllMocks());

    const NOW = new Date('2026-12-26T12:00:00Z');

    it('warns when rates are still expired or expiring after the refresh, with the dates it asked for', async () => {
      const { scheduler, cache, rates } = build(
        true,
        [{ uf: 'SP', ncm: '22030000' }],
        { expired: 2, expiringSoon: 1 },
      );
      rates.refresh.mockResolvedValue({ status: 'not_found' });
      await scheduler.run(NOW, 0);
      expect(cache.countValidity).toHaveBeenCalledWith(
        '2026-12-26',
        '2027-01-02',
      );
      expect(warns).toHaveLength(1);
      expect(warns[0]).toContain('2 cached rates already expired');
      expect(warns[0]).toContain('1 expiring within 7 days');
    });

    it('does not warn when everything was renewed', async () => {
      const { scheduler, rates } = build(true, [{ uf: 'SP', ncm: '22030000' }]);
      rates.refresh.mockResolvedValue({ status: 'found' });
      await scheduler.run(NOW, 0);
      expect(warns).toEqual([]);
      expect(others.join('\n')).toContain('1 of 1 rates');
    });

    it('stays quiet and does not read the cache again when nothing was due', async () => {
      const { scheduler, cache } = build(true, []);
      await scheduler.run(NOW, 0);
      expect(cache.countValidity).not.toHaveBeenCalled();
      expect(warns).toEqual([]);
    });

    it('also warns about stale data when it stops after three failures', async () => {
      const { scheduler, rates } = build(
        true,
        ['1', '2', '3', '4'].map((n) => ({ uf: 'SP', ncm: `0000000${n}` })),
        { expired: 4, expiringSoon: 0 },
      );
      rates.refresh.mockResolvedValue({ status: 'error' });
      await scheduler.run(NOW, 0);
      expect(warns).toHaveLength(2);
      expect(warns[0]).toContain('stopped after 3 failures');
      expect(warns[1]).toContain('4 cached rates already expired');
    });

    it('a failure reading the cache is logged without breaking the job', async () => {
      const { scheduler, cache, rates } = build(true, [
        { uf: 'SP', ncm: '22030000' },
      ]);
      rates.refresh.mockResolvedValue({ status: 'found' });
      cache.countValidity.mockRejectedValue(new Error(`db ${TOKEN}`));
      await expect(scheduler.run(NOW, 0)).resolves.toBeUndefined();
      expect(warns.join('\n')).toContain('could not check the cache validity');
      expect(warns.join('\n')).not.toContain(TOKEN);
    });

    it('with the real client, 403 on every NCM: warns and never leaks the token or the CNPJ', async () => {
      fetchMock.mockImplementation(() =>
        Promise.resolve(new Response('{}', { status: 403 })),
      );
      const client = new IbptApiClient({
        get: (key: string) => ({ IBPT_API_TOKEN: TOKEN, IBPT_CNPJ: CNPJ })[key],
      } as unknown as ConfigService);
      const cache = {
        listEndingBy: jest
          .fn()
          .mockResolvedValue(
            ['1', '2', '3', '4'].map((n) => ({ uf: 'SP', ncm: `0000000${n}` })),
          ),
        countValidity: jest
          .fn()
          .mockResolvedValue({ expired: 4, expiringSoon: 0 }),
        get: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(),
      };
      const rates = new IbptRatesService(
        { lookup: jest.fn() } as unknown as IbptTable,
        client,
        cache as unknown as IbptRateCache,
      );
      const scheduler = new NfeIbptRefreshScheduler(
        client,
        cache as unknown as IbptRateCache,
        rates,
      );
      await scheduler.run(NOW, 0);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const all = [...warns, ...others].join('\n');
      expect(all).toContain('refused the credentials');
      expect(all).toContain('stale data');
      expect(all).not.toContain(TOKEN);
      expect(all).not.toContain(CNPJ);
    });
  });
});
