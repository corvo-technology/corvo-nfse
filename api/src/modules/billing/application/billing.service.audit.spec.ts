import * as sentry from '@/infra/observability/sentry-reporter';
import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { runWithAuditActor } from '@/modules/account-audit/application/audit-actor.context';
import type { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { FakeAccountAudit } from '@/modules/account-audit/testing/fake-account-audit';
import { failingAccountAudit } from '@/modules/account-audit/testing/failing-account-audit';
import type { BillingProvider } from '../domain/billing-provider.port';
import type { BillingRepository } from '../domain/billing.repository';
import { BillingService } from './billing.service';

const body = Buffer.from('{"id":"evt"}');
const FUTURE = new Date(Date.now() + 20 * 86_400_000);

function build(
  opts: { currentSlug?: string; audit?: AccountAuditRecorder } = {},
) {
  const currentSlug = opts.currentSlug ?? 'free';
  const repository = {
    customerTenant: jest.fn().mockResolvedValue('tenant-1'),
    locked: jest.fn((_t: string, work: () => Promise<unknown>) => work()),
    lockedProviderEvent: jest.fn((_id: string, work: () => Promise<void>) =>
      work(),
    ),
    eventSeen: jest.fn().mockResolvedValue(false),
    recordEvent: jest.fn().mockResolvedValue(undefined),
    billing: jest.fn().mockResolvedValue({
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
    }),
    plan: jest.fn(async (slug: string) => ({
      id: `plan-${slug}`,
      slug,
      name: 'Equipe',
      monthlyCreditAllowance: 250,
      maxActiveCompanies: 999999,
      creditUnitPriceCents: 0,
      active: true,
    })),
    current: jest.fn().mockResolvedValue({
      plan: { id: `plan-${currentSlug}`, slug: currentSlug },
      period: { authorized: 0, reserved: 0, included: 0 },
    }),
    setPlan: jest.fn().mockResolvedValue(undefined),
    saveBilling: jest.fn().mockResolvedValue(undefined),
    savePeriod: jest.fn().mockResolvedValue(undefined),
  };
  const subscription = {
    id: 'sub_1',
    customerId: 'cus_1',
    status: 'active',
    planSlug: 'equipe',
    paidPlanSlug: 'equipe',
    periodStart: new Date(),
    periodEnd: FUTURE,
    paidUntil: FUTURE,
    included: 10000,
    cancelAtPeriodEnd: false,
    pendingPlanSlug: null,
  };
  const provider = {
    verifyEvent: jest.fn().mockReturnValue({
      id: 'evt_1',
      type: 'customer.subscription.updated',
      customerId: 'cus_1',
      subscriptionId: 'sub_1',
    }),
    subscription: jest.fn().mockResolvedValue(subscription),
    scheduleChange: jest.fn().mockResolvedValue(undefined),
  };
  const audit = opts.audit ?? new FakeAccountAudit();
  const eventBus = { publishBestEffort: jest.fn() };
  const service = new BillingService(
    {} as TenantWorkDiscovery,
    repository as unknown as BillingRepository,
    provider as unknown as BillingProvider,
    undefined,
    eventBus as never,
    audit,
  );
  return {
    service,
    repository,
    provider,
    eventBus,
    subscription,
    audit: audit as FakeAccountAudit,
  };
}

describe('BillingService audit', () => {
  afterEach(() => jest.restoreAllMocks());

  it('records a plan change coming from the provider webhook as Sistema', async () => {
    const f = build({ currentSlug: 'free' });
    await f.service.webhook(body, 'sig');
    expect(f.audit.events).toHaveLength(1);
    expect(f.audit.events[0]).toMatchObject({
      tenantId: 'tenant-1',
      action: 'billing.plan_changed',
      actor: { type: 'system', id: null },
      target: { type: 'plan', id: 'equipe' },
      metadata: { from: 'free', to: 'equipe' },
    });
  });

  it('records the member who asked for the change when it comes from a request', async () => {
    const f = build({ currentSlug: 'free' });
    await runWithAuditActor({ type: 'user', id: 'u1' }, () =>
      f.service.changePlan('tenant-1', 'equipe'),
    );
    expect(f.audit.events).toHaveLength(1);
    expect(f.audit.events[0]).toMatchObject({
      action: 'billing.plan_changed',
      actor: { type: 'user', id: 'u1' },
    });
  });

  it('records nothing when the plan did not change', async () => {
    const f = build({ currentSlug: 'equipe' });
    await f.service.webhook(body, 'sig');
    expect(f.audit.events).toHaveLength(0);
  });

  it('keeps the action when the recorder fails', async () => {
    jest.spyOn(sentry, 'captureRuntimeException').mockReturnValue(undefined);
    const f = build({ currentSlug: 'free', audit: failingAccountAudit() });
    await expect(f.service.webhook(body, 'sig')).resolves.toBeUndefined();
    expect(f.repository.setPlan).toHaveBeenCalled();
    expect(f.repository.recordEvent).toHaveBeenCalled();
  });

  describe('plan-activated e-mail', () => {
    const planNotices = (f: ReturnType<typeof build>) =>
      f.eventBus.publishBestEffort.mock.calls
        .map(([e]) => (e as { notice: { kind: string } }).notice)
        .filter((n) => n.kind === 'plan-activated');

    it('is published when the subscription moves the tenant onto a paid plan', async () => {
      const f = build({ currentSlug: 'free' });
      f.provider.verifyEvent.mockReturnValue({
        id: 'evt_9',
        type: 'invoice.paid',
        customerId: 'cus_1',
        subscriptionId: 'sub_1',
        invoice: { id: 'in_1', amountCents: 11990, paidAt: new Date() },
      });
      await f.service.webhook(body, 'sig');
      expect(planNotices(f)).toEqual([
        expect.objectContaining({
          planSlug: 'equipe',
          method: 'card',
          cycle: 'monthly',
          amountCents: 11990,
          renewsAt: FUTURE,
        }),
      ]);
    });

    it('is published on an upgrade to another paid plan', async () => {
      const f = build({ currentSlug: 'solo' });
      await f.service.webhook(body, 'sig');
      expect(planNotices(f)).toHaveLength(1);
    });

    it('is not published on a renewal or a sync of the plan the tenant already has', async () => {
      const f = build({ currentSlug: 'equipe' });
      await f.service.webhook(body, 'sig');
      await f.service.webhook(body, 'sig');
      expect(planNotices(f)).toHaveLength(0);
    });

    it('is not published when the subscription ends (back to free)', async () => {
      const f = build({ currentSlug: 'equipe' });
      f.provider.subscription.mockResolvedValue({
        ...f.subscription,
        status: 'canceled',
      });
      await f.service.webhook(body, 'sig');
      expect(planNotices(f)).toHaveLength(0);
    });
  });
});
