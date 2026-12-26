import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import type { NfseWorkflowService } from '../application/nfse-workflow.service';
import type {
  IOutboxRepository,
  StalledWindow,
} from '../domain/outbox.repository';
import {
  ABANDONED_QUEUE_REASON,
  STALLED_REVIVE_MAX_AGE_MS,
  STALLED_REVIVE_MIN_AGE_MS,
  StalledQueuedRecoveryScheduler,
} from './stalled-queued-recovery.scheduler';

describe('StalledQueuedRecoveryScheduler', () => {
  const reviveStalledInvoices = jest.fn();
  const findAbandonedInvoiceIds = jest.fn();
  const sendAbandonedToReview = jest.fn();
  const kinds: string[] = [];
  const build = (tenants: string[]) =>
    new StalledQueuedRecoveryScheduler(
      {
        visit: async (kind: string, work: (t: string) => Promise<void>) => {
          kinds.push(kind);
          for (const t of tenants) await work(t);
        },
      } as unknown as TenantWorkDiscovery,
      {
        reviveStalledInvoices,
        findAbandonedInvoiceIds,
      } as unknown as IOutboxRepository,
      { sendAbandonedToReview } as unknown as NfseWorkflowService,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    kinds.length = 0;
    findAbandonedInvoiceIds.mockResolvedValue([]);
    sendAbandonedToReview.mockResolvedValue(true);
  });

  it('revives, per workspace, invoices queued between 30 minutes and 48 hours', async () => {
    reviveStalledInvoices.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    const before = Date.now();

    await expect(build(['a', 'b']).run()).resolves.toEqual({
      revived: 2,
      sentToReview: 0,
    });

    expect(kinds).toEqual(['stalled-queued']);
    expect(reviveStalledInvoices).toHaveBeenCalledTimes(2);
    const [tenant, window, limit] = reviveStalledInvoices.mock.calls[0] as [
      string,
      StalledWindow,
      number,
    ];
    expect(tenant).toBe('a');
    expect(limit).toBe(100);
    // The window is taken while the job runs: between `before` and `after`.
    const after = Date.now();
    expect(window.olderThan.getTime()).toBeGreaterThanOrEqual(
      before - STALLED_REVIVE_MIN_AGE_MS,
    );
    expect(window.olderThan.getTime()).toBeLessThanOrEqual(
      after - STALLED_REVIVE_MIN_AGE_MS,
    );
    expect(window.newerThan.getTime()).toBeGreaterThanOrEqual(
      before - STALLED_REVIVE_MAX_AGE_MS,
    );
    expect(window.newerThan.getTime()).toBeLessThanOrEqual(
      after - STALLED_REVIVE_MAX_AGE_MS,
    );
    expect(STALLED_REVIVE_MIN_AGE_MS).toBe(30 * 60_000);
    expect(STALLED_REVIVE_MAX_AGE_MS).toBe(48 * 3_600_000);
  });

  it('sends the ones stuck for more than 48 hours to manual review, with the reason', async () => {
    reviveStalledInvoices.mockResolvedValue(0);
    findAbandonedInvoiceIds.mockResolvedValueOnce(['i1', 'i2']);
    sendAbandonedToReview
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    await expect(build(['a']).run()).resolves.toEqual({
      revived: 0,
      sentToReview: 1,
    });

    expect(sendAbandonedToReview).toHaveBeenCalledWith(
      'i1',
      'a',
      ABANDONED_QUEUE_REASON,
    );
    expect(sendAbandonedToReview).toHaveBeenCalledTimes(2);
  });

  it('stops at the budget of the run, shared by all workspaces', async () => {
    reviveStalledInvoices.mockResolvedValueOnce(100);

    await expect(build(['a', 'b']).run()).resolves.toEqual({
      revived: 100,
      sentToReview: 0,
    });

    expect(reviveStalledInvoices).toHaveBeenCalledTimes(1);
    expect(findAbandonedInvoiceIds).not.toHaveBeenCalled();
  });
});
