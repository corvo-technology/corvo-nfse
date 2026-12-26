import type { ConfigService } from '@nestjs/config';
import type { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import type { OutboxService } from '@/modules/invoice/application/outbox.service';
import type { INfeDocumentRepository } from '../domain/nfe-document.repository';
import { NfeManualReviewSweepScheduler } from './nfe-manual-review-sweep.scheduler';

describe('NfeManualReviewSweepScheduler', () => {
  const findManualReview = jest.fn();
  const enqueue = jest.fn();
  const settings: Record<string, unknown> = {};
  const build = (tenants: string[]) =>
    new NfeManualReviewSweepScheduler(
      {
        visit: async (_k: string, work: (t: string) => Promise<void>) => {
          for (const t of tenants) await work(t);
        },
      } as unknown as TenantWorkDiscovery,
      { findManualReview } as unknown as INfeDocumentRepository,
      { enqueue } as unknown as OutboxService,
      { get: (k: string) => settings[k] } as unknown as ConfigService,
    );
  const ref = (
    id: string,
    tenantId: string,
    environment: 'test' | 'live',
    hoursInReview: number | null,
  ) => ({
    id,
    tenantId,
    companyId: 'c',
    environment,
    reviewSince:
      hoursInReview === null
        ? null
        : new Date(Date.now() - hoursInReview * 3_600_000),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of Object.keys(settings)) delete settings[k];
    settings.MANUAL_REVIEW_SWEEP_BATCH = 3;
    settings.MANUAL_REVIEW_SWEEP_PER_TENANT = 2;
    settings.MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS = 30;
    settings.MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS = 24;
    enqueue.mockResolvedValue(true);
  });

  it('queues one look per note, in both environments, with the waiting time rule', async () => {
    findManualReview.mockResolvedValue([
      ref('live-old', 'a', 'live', 30),
      ref('test-new', 'a', 'test', 1),
    ]);
    await build(['a']).handle();
    const sent = (
      enqueue.mock.calls as [
        {
          type: string;
          environment: string;
          aggregateId: string;
          payload: { autoDiscard: boolean };
        },
      ][]
    ).map(([m]) => [
      m.type,
      m.environment,
      m.aggregateId,
      m.payload.autoDiscard,
    ]);
    expect(sent).toEqual([
      ['nfe.manual_review_sweep', 'live', 'live-old', true],
      ['nfe.manual_review_sweep', 'test', 'test-new', false],
    ]);
  });

  it('no auto discard when the time in review is unknown or the rule is off', async () => {
    findManualReview.mockResolvedValue([ref('x', 'a', 'live', null)]);
    await build(['a']).handle();
    expect(
      (enqueue.mock.calls[0] as [{ payload: { autoDiscard: boolean } }])[0]
        .payload.autoDiscard,
    ).toBe(false);
    enqueue.mockClear();
    settings.MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS = 0;
    findManualReview.mockResolvedValue([ref('x', 'a', 'live', 500)]);
    await build(['a']).handle();
    expect(
      (enqueue.mock.calls[0] as [{ payload: { autoDiscard: boolean } }])[0]
        .payload.autoDiscard,
    ).toBe(false);
  });

  it('is fair: each workspace gets its share and the batch bounds the run', async () => {
    findManualReview.mockImplementation((t: string, _s: Date, limit: number) =>
      Promise.resolve(
        Array.from({ length: limit }, (_, i) => ref(`${t}-${i}`, t, 'live', 1)),
      ),
    );
    await build(['a', 'b', 'c']).handle();
    // a takes 2 (its share), b takes the 1 left, c gets nothing.
    expect(
      findManualReview.mock.calls.map((c: unknown[]) => [c[0], c[2]]),
    ).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
    expect(enqueue).toHaveBeenCalledTimes(3);
  });

  it('one message id per note per half hour: a second run in the same half hour repeats the key', async () => {
    findManualReview.mockResolvedValue([ref('n1', 'a', 'live', 30)]);
    await build(['a']).handle();
    await build(['a']).handle();
    const keys = (enqueue.mock.calls as [{ dedupeKey: string }][]).map(
      ([m]) => m.dedupeKey,
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toMatch(/^review-sweep:n1:\d+$/);
  });

  it('once a day it also looks at the notes past the age limit', async () => {
    findManualReview.mockResolvedValue([ref('ancient', 'a', 'live', 900)]);
    await build(['a']).handleOld();
    expect(findManualReview).toHaveBeenCalledWith(
      'a',
      expect.any(Date),
      2,
      'old',
    );
    expect(
      (enqueue.mock.calls[0] as [{ dedupeKey: string }])[0].dedupeKey,
    ).toMatch(/^review-sweep:ancient:d\d+$/);
  });

  it('a failure to queue one note does not stop the others', async () => {
    findManualReview.mockResolvedValue([
      ref('n1', 'a', 'live', 1),
      ref('n2', 'a', 'live', 1),
    ]);
    enqueue.mockRejectedValueOnce(new Error('db'));
    await build(['a']).handle();
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the sweep is disabled', async () => {
    settings.MANUAL_REVIEW_SWEEP_ENABLED = false;
    await build(['a']).handle();
    await build(['a']).handleOld();
    expect(findManualReview).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });
});
