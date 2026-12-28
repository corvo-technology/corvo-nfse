import type { BillingUsageService } from './billing-usage.service';
import { NoopBillingUsageService } from './noop-billing-usage.service';

describe('NoopBillingUsageService', () => {
  const service = new NoopBillingUsageService();

  it('reserves and settles nothing', async () => {
    await expect(service.reserve()).resolves.toBeNull();
    await expect(service.settle()).resolves.toBeUndefined();
  });

  it('answers a neutral status', async () => {
    const status = await service.status('tenant');
    expect(status).toMatchObject({
      blocked: false,
      dailyUsage: 0,
      avulsoBalance: 0,
      period: { authorized: 0, reserved: 0, tenantId: 'tenant' },
    });
  });
});

describe('NoopBillingUsageService with note types', () => {
  it('never limits, meters or debits any type on self-hosted', async () => {
    const usage: BillingUsageService = new NoopBillingUsageService();
    for (const type of ['nfse', 'nfe', 'nfce'])
      await expect(usage.reserve('tenant', type)).resolves.toBeNull();
    await expect(usage.status('tenant')).resolves.toMatchObject({
      blocked: false,
      unlimited: true,
      services: { unlimited: true, included: null, remaining: null },
      products: { unlimited: true, included: null, remaining: null },
      packRemaining: 0,
    });
  });
});
