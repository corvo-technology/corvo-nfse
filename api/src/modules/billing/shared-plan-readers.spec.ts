import { AccountNoticeListener } from '@/modules/credits-alerts/account-notice.listener';
import { CreditsLowNotifier } from '@/modules/credits-alerts/credits-low.notifier';
import { WorkspaceService } from '@/modules/auth/application/workspace.service';
import { createCreditsPurchaseHandler } from '@/modules/mcp/tools/credits-purchase.tool';
import { PlatformCreditGrantService } from '@/modules/platform-admin/application/platform-credit-grant.service';
import { monthlySummaryEmail } from '@/infra/external/email/email-templates';
import { accountNotice } from '@/shared/events/account-notice.events';

const PAYER = '11111111-1111-4111-8111-111111111111';
const CHILD = '22222222-2222-4222-8222-222222222222';

describe('shared plan: who is told and what is refused', () => {
  it('sends the low-credits warning of a shared workspace to the payer', async () => {
    const period = {
      id: 'p',
      included: 10,
      authorized: 9,
      reserved: 0,
      periodEnd: new Date(Date.now() + 86_400_000),
    };
    const status = jest.fn((tenantId: string) =>
      Promise.resolve(
        tenantId === CHILD
          ? { shared: { payerTenantId: PAYER } }
          : {
              plan: { name: 'Solo' },
              period,
              unlimited: false,
              services: { included: 10, used: 9, reserved: 0 },
              products: { included: 0, used: 0, reserved: 0 },
            },
      ),
    );
    const emailsFor = jest.fn().mockResolvedValue(['dono@example.com']);
    const enqueueCreditsLow = jest.fn();
    const notifier = new CreditsLowNotifier(
      { status } as never,
      { emailsFor } as never,
      { enqueueCreditsLow } as never,
      { acquire: jest.fn().mockResolvedValue({}) } as never,
      { perDay: jest.fn().mockResolvedValue(null) } as never,
      { isOn: () => false } as never,
    );
    await notifier.onUsageChanged({ tenantId: CHILD } as never);
    expect(emailsFor).toHaveBeenCalledTimes(1);
    expect(emailsFor).toHaveBeenCalledWith(PAYER);
    expect(enqueueCreditsLow).toHaveBeenCalledTimes(1);
  });

  it("e-mails the payer's owner once per period when a limit is reached, in pt and en", async () => {
    const taken = new Set<string>();
    const enqueueNotice = jest.fn();
    const listener = new AccountNoticeListener(
      {
        ownerEmailsFor: jest.fn().mockResolvedValue(['dono@example.com']),
      } as never,
      { enqueueNotice } as never,
      { get: () => undefined } as never,
      {
        acquire: (key: string) => {
          if (taken.has(key)) return Promise.resolve(null);
          taken.add(key);
          return Promise.resolve({ key });
        },
      } as never,
    );
    const event = accountNotice(PAYER, {
      kind: 'workspace-limit-reached',
      sharedTenantId: CHILD,
      workspaceName: 'Cliente A',
      periodStart: new Date('2026-12-01'),
      periodEnd: new Date('2027-01-01'),
    });
    await listener.handle(event);
    await listener.handle(event);
    expect(enqueueNotice).toHaveBeenCalledTimes(1);
    const [, email] = enqueueNotice.mock.calls[0] as [string, { text: string }];
    expect(email.text).toContain('Cliente A');
    expect(email.text).toContain('que usa o seu plano');
  });

  it('refuses the MCP purchase, preview included', async () => {
    const start = jest.fn();
    const handler = createCreditsPurchaseHandler({ start }, undefined, {
      status: jest.fn().mockResolvedValue({ shared: {} }),
    });
    for (const confirm of [false, true])
      await expect(
        handler({ units: 10, method: 'pix', confirm }, {
          activeTenantId: CHILD,
        } as never),
      ).rejects.toMatchObject({
        response: { code: 'WORKSPACE_PLAN_SHARED' },
      });
    expect(start).not.toHaveBeenCalled();
  });

  it('has nothing to share on a self-hosted instance', async () => {
    const service = new WorkspaceService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      'self_hosted',
    );
    await expect(
      service.create({ id: PAYER } as never, {
        name: 'X',
        creationKey: 'key-12345',
        billing: 'shared',
        currentTenantId: PAYER,
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_SHARING_UNAVAILABLE' },
    });
  });

  it('refuses a platform grant to a shared workspace, whose notes could not be spent', async () => {
    const grantBonus = jest.fn();
    const service = new PlatformCreditGrantService(
      { execute: jest.fn() } as never,
      { insert: jest.fn() } as never,
      { grantBonus, invalidateBalance: jest.fn() } as never,
      {
        findById: jest
          .fn()
          .mockResolvedValue({ id: CHILD, billingTenantId: PAYER }),
      } as never,
      { publishBestEffort: jest.fn() } as never,
    );
    await expect(
      service.grant(
        { authUserId: 'u', email: 'a@example.com', ipHash: null },
        CHILD,
        { amount: 5, reason: 'teste', notifyUser: false },
        'key-1',
      ),
    ).rejects.toMatchObject({ response: { code: 'WORKSPACE_PLAN_SHARED' } });
    expect(grantBonus).not.toHaveBeenCalled();
  });

  it('leaves the balance out of a monthly summary without one', () => {
    const email = monthlySummaryEmail({
      monthLabel: 'dezembro de 2026',
      count: 1,
      total: 'R$ 1,00',
      topCustomers: [],
      rejected: 0,
      creditsRemaining: null,
      hasAccountant: false,
      accountantUrl: 'https://example.com',
    });
    expect(email.text).not.toContain('restam');
  });
});
