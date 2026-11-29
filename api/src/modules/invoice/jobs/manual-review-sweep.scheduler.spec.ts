import type { ConfigService } from '@nestjs/config';
import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import type { BullmqQueueService } from '@/infra/redis/bullmq-queue.service';
import type { IInvoiceRepository } from '../domain/invoice.repository';
import {
  ManualReviewSweepScheduler,
  reviewedLongEnough,
} from './manual-review-sweep.scheduler';

describe('ManualReviewSweepScheduler', () => {
  const findManualReview = jest.fn();
  const add = jest.fn();
  const settings: Record<string, unknown> = {};
  const build = (tenants: string[]) =>
    new ManualReviewSweepScheduler(
      {
        visit: async (_k: string, work: (t: string) => Promise<void>) => {
          for (const t of tenants) await work(t);
        },
      } as unknown as TenantWorkDiscovery,
      { findManualReview } as unknown as IInvoiceRepository,
      { add } as unknown as BullmqQueueService,
      { get: (k: string) => settings[k] } as unknown as ConfigService,
    );
  const rows = (tenantId: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${tenantId}-${i}`,
      tenantId,
      companyId: 'c',
    }));

  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of Object.keys(settings)) delete settings[k];
    settings.MANUAL_REVIEW_SWEEP_BATCH = 3;
    settings.MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS = 30;
    add.mockResolvedValue({});
  });

  it('queues query-only checks and respects the batch across tenants', async () => {
    findManualReview.mockImplementation((t: string, _s: Date, limit: number) =>
      Promise.resolve(rows(t, Math.min(limit, 2))),
    );

    await build(['a', 'b', 'c']).handle();

    expect(add).toHaveBeenCalledTimes(3);
    for (const [queue, , data] of add.mock.calls as unknown[][]) {
      expect(queue).toBe('nfse-reconciliation');
      expect(data).toMatchObject({ review: 'sweep' });
    }
    expect(findManualReview).toHaveBeenCalledTimes(2);
    expect(findManualReview).toHaveBeenNthCalledWith(
      2,
      'b',
      expect.any(Date),
      1,
      'recent',
    );
  });

  it('checks a test invoice on the test twin and a live one on the live queue', async () => {
    findManualReview.mockResolvedValue([
      { id: 'l1', tenantId: 'a', companyId: 'c', environment: 'live' },
      { id: 't1', tenantId: 'a', companyId: 'c', environment: 'test' },
    ]);
    await build(['a']).handle();
    expect(
      (add.mock.calls as [string, string, { invoiceId: string }][]).map(
        ([queue, , data]) => [queue, data.invoiceId],
      ),
    ).toEqual([
      ['nfse-reconciliation', 'l1'],
      ['nfse-reconciliation-test', 't1'],
    ]);
  });

  it('skips invoices older than the age limit', async () => {
    findManualReview.mockResolvedValue([]);
    await build(['a']).handle();
    const since = (findManualReview.mock.calls as unknown[][])[0][1] as Date;
    const days = (Date.now() - since.getTime()) / 86_400_000;
    expect(days).toBeCloseTo(30, 1);
  });

  it('one workspace never takes more than its share of the batch', async () => {
    settings.MANUAL_REVIEW_SWEEP_BATCH = 50;
    settings.MANUAL_REVIEW_SWEEP_PER_TENANT = 2;
    findManualReview.mockImplementation((t: string, _s: Date, limit: number) =>
      Promise.resolve(rows(t, limit)),
    );
    await build(['a', 'b']).handle();
    expect(findManualReview.mock.calls.map((c: unknown[]) => c[2])).toEqual([
      2, 2,
    ]);
  });

  it('marks for auto discard only what waited long enough in review', async () => {
    settings.MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS = 24;
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
    findManualReview.mockResolvedValue([
      {
        id: 'old',
        tenantId: 'a',
        companyId: 'c',
        environment: 'live',
        reviewSince: hoursAgo(30),
      },
      {
        id: 'new',
        tenantId: 'a',
        companyId: 'c',
        environment: 'live',
        reviewSince: hoursAgo(2),
      },
      {
        id: 'unknown',
        tenantId: 'a',
        companyId: 'c',
        environment: 'live',
        reviewSince: null,
      },
    ]);
    await build(['a']).handle();
    expect(
      (
        add.mock.calls as [
          string,
          string,
          { invoiceId: string; autoDiscard: boolean },
        ][]
      ).map(([, , data]) => [data.invoiceId, data.autoDiscard]),
    ).toEqual([
      ['old', true],
      ['new', false],
      ['unknown', false],
    ]);
  });

  it('never marks for auto discard when the rule is off (0 hours)', async () => {
    settings.MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS = 0;
    findManualReview.mockResolvedValue([
      {
        id: 'old',
        tenantId: 'a',
        companyId: 'c',
        environment: 'live',
        reviewSince: new Date(0),
      },
    ]);
    await build(['a']).handle();
    expect((add.mock.calls[0] as unknown[])[2]).toMatchObject({
      autoDiscard: false,
    });
  });

  it('once a day it also looks at the invoices past the age limit, with their own job id', async () => {
    findManualReview.mockResolvedValue(rows('a', 1));
    await build(['a']).handleOld();
    expect(findManualReview).toHaveBeenCalledWith(
      'a',
      expect.any(Date),
      expect.any(Number),
      'old',
    );
    const options = (add.mock.calls[0] as unknown[])[3] as {
      idempotencyKey: string;
    };
    expect(options.idempotencyKey).toMatch(/^review-sweep:a-0:d\d+$/);
  });

  it('the half-hour job id is one per invoice per half hour', async () => {
    findManualReview.mockResolvedValue(rows('a', 1));
    await build(['a']).handle();
    await build(['a']).handle();
    const keys = (add.mock.calls as unknown[][]).map(
      (c) => (c[3] as { idempotencyKey: string }).idempotencyKey,
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it('the old-invoice run is off too when the sweep is disabled', async () => {
    settings.MANUAL_REVIEW_SWEEP_ENABLED = false;
    await build(['a']).handleOld();
    expect(findManualReview).not.toHaveBeenCalled();
  });

  it('does nothing when disabled', async () => {
    settings.MANUAL_REVIEW_SWEEP_ENABLED = false;
    await build(['a']).handle();
    expect(findManualReview).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });
});

describe('reviewedLongEnough', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  it('is true from the configured hours on, false before, and never without a time or with 0', () => {
    expect(reviewedLongEnough(new Date(now - 24 * 3_600_000), 24, now)).toBe(
      true,
    );
    expect(reviewedLongEnough(new Date(now - 23 * 3_600_000), 24, now)).toBe(
      false,
    );
    expect(reviewedLongEnough(null, 24, now)).toBe(false);
    expect(reviewedLongEnough(new Date(0), 0, now)).toBe(false);
  });
});
