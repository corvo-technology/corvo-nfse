import type { ConfigService } from '@nestjs/config';
import { MonitorScheduler } from './monitor.scheduler';

function setup(enabled: boolean, lock: unknown = { key: 'k' }) {
  const monitor = { run: jest.fn().mockResolvedValue(null) };
  const locks = {
    acquire: jest.fn().mockResolvedValue(lock),
    release: jest.fn().mockResolvedValue(true),
  };
  const config = {
    get: (key: string) => (key === 'MONITOR_ENABLED' ? enabled : undefined),
  } as unknown as ConfigService;
  const scheduler = new MonitorScheduler(
    config,
    monitor as never,
    locks as never,
  );
  return { scheduler, monitor, locks };
}

describe('MonitorScheduler', () => {
  it('roda no minuto 15, depois da conferência de pagamentos (minuto 0)', () => {
    const cron = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      MonitorScheduler.prototype.handle,
    ) as { cronTime: string };
    expect(cron.cronTime).toBe('15 * * * *');
  });

  it('MONITOR_ENABLED=false não toma a trava nem roda', async () => {
    const f = setup(false);
    await f.scheduler.handle();
    expect(f.locks.acquire).not.toHaveBeenCalled();
    expect(f.monitor.run).not.toHaveBeenCalled();
  });

  it('ligado: toma a trava, roda e solta', async () => {
    const f = setup(true);
    await f.scheduler.handle();
    expect(f.monitor.run).toHaveBeenCalledTimes(1);
    expect(f.locks.release).toHaveBeenCalledTimes(1);
  });

  it('outro worker com a trava: não roda', async () => {
    const f = setup(true, null);
    await f.scheduler.handle();
    expect(f.monitor.run).not.toHaveBeenCalled();
  });

  it('erro na rodada não derruba o job e a trava é solta', async () => {
    const f = setup(true);
    f.monitor.run.mockRejectedValue(new Error('boom'));
    await expect(f.scheduler.handle()).resolves.toBeUndefined();
    expect(f.locks.release).toHaveBeenCalledTimes(1);
  });
});
