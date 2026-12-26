import type { ConfigService } from '@nestjs/config';
import type { BillingService } from '../application/billing.service';
import type { WooviPaymentsService } from '../application/woovi-payments.service';
import { withCronCheckIn } from '@/shared/observability/sentry-cron-checkin';
import { BillingScheduler } from './billing.scheduler';

jest.mock('@/shared/observability/sentry-cron-checkin', () => ({
  withCronCheckIn: jest.fn((_slug: unknown, cb: () => Promise<unknown>) =>
    cb(),
  ),
}));

describe('BillingScheduler', () => {
  const billing = { reconcile: jest.fn() };
  const woovi = { reconcilePending: jest.fn() };

  function build(slug: string | undefined) {
    const config = { get: jest.fn().mockReturnValue(slug) };
    return new BillingScheduler(
      billing as unknown as BillingService,
      woovi as unknown as WooviPaymentsService,
      config as unknown as ConfigService,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    billing.reconcile.mockResolvedValue(undefined);
    woovi.reconcilePending.mockResolvedValue(undefined);
  });

  it('roda Stripe e Woovi dentro do check-in com o slug configurado', async () => {
    await build('corvo-billing-hourly').reconcile();
    expect(withCronCheckIn).toHaveBeenCalledWith(
      'corvo-billing-hourly',
      expect.any(Function),
    );
    expect(billing.reconcile).toHaveBeenCalledTimes(1);
    expect(woovi.reconcilePending).toHaveBeenCalledTimes(1);
  });

  it('slug vazio vira undefined (sem check-in)', async () => {
    await build('').reconcile();
    expect(withCronCheckIn).toHaveBeenCalledWith(
      undefined,
      expect.any(Function),
    );
  });

  it('falha de uma etapa só é logada: a outra roda e o job não falha', async () => {
    billing.reconcile.mockRejectedValue(new Error('stripe fora'));
    await expect(build('x').reconcile()).resolves.toBeUndefined();
    expect(woovi.reconcilePending).toHaveBeenCalledTimes(1);
  });
});
