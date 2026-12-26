import type { IbptApiClient } from '../infra/ibpt/ibpt-api.client';
import type { IbptRateCache } from '../infra/ibpt/ibpt-rate-cache';
import type { IbptRatesService } from '../infra/ibpt/ibpt-rates.service';
import { NfeIbptRefreshScheduler } from './nfe-ibpt-refresh.scheduler';

function build(enabled: boolean, due: { uf: string; ncm: string }[]) {
  const cache = { listEndingBy: jest.fn().mockResolvedValue(due) };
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
});
