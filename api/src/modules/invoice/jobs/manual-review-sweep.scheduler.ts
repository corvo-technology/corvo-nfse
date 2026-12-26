import { queueFor } from '@/infra/redis/queue-routing';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { BullmqQueueService } from '@/infra/redis/bullmq-queue.service';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '../domain/invoice.repository';

const INTERVAL_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

/** True when the invoice has been in manual review for at least `hours` (0 turns the rule off). */
export function reviewedLongEnough(
  since: Date | null | undefined,
  hours: number,
  now = Date.now(),
): boolean {
  if (hours <= 0 || !since) return false;
  return now - new Date(since).getTime() >= hours * 3_600_000;
}

/**
 * Every 30 minutes, asks the fiscal portal about invoices parked in manual review (both environments,
 * every workspace). Each invoice becomes one `review: 'sweep'` reconciliation job that authorizes it
 * if the portal already has its DPS. It never resends. After `MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS`
 * in review, the same job also rejects the invoice (credit refunded) when the portal confirms the
 * DPS was never registered. The per-run batch bounds the work; each workspace gets a fair share.
 * Invoices older than the age limit are still checked, once a day.
 */
@Injectable()
export class ManualReviewSweepScheduler {
  private readonly logger = new Logger(ManualReviewSweepScheduler.name);

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    @Inject(INVOICE_REPOSITORY)
    private readonly invoices: IInvoiceRepository,
    private readonly queues: BullmqQueueService,
    private readonly config: ConfigService,
  ) {}

  @Cron('*/30 * * * *')
  async handle(): Promise<void> {
    if (!(this.config.get<boolean>('MANUAL_REVIEW_SWEEP_ENABLED') ?? true))
      return;
    await observeScheduledTask('invoice.manual-review-sweep', () =>
      this.run('recent'),
    );
  }

  /** Once a day: the invoices past the age limit, so they can still end. */
  @Cron('20 6 * * *')
  async handleOld(): Promise<void> {
    if (!(this.config.get<boolean>('MANUAL_REVIEW_SWEEP_ENABLED') ?? true))
      return;
    await observeScheduledTask('invoice.manual-review-sweep-old', () =>
      this.run('old'),
    );
  }

  private async run(age: 'recent' | 'old'): Promise<void> {
    const batch = this.config.get<number>('MANUAL_REVIEW_SWEEP_BATCH') ?? 50;
    const perTenant =
      this.config.get<number>('MANUAL_REVIEW_SWEEP_PER_TENANT') ?? 10;
    const maxAgeDays =
      this.config.get<number>('MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS') ?? 30;
    const discardAfterHours =
      this.config.get<number>('MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS') ?? 24;
    const now = Date.now();
    const since = new Date(now - maxAgeDays * DAY_MS);
    // One job id per invoice per half hour (per day for the old ones): overlapping runs never queue
    // the same check twice.
    const bucket =
      age === 'old'
        ? `d${Math.floor(now / DAY_MS)}`
        : Math.floor(now / INTERVAL_MS);
    let queued = 0;
    await this.discovery.visit('manual-review-sweep', async (tenantId) => {
      const room = Math.min(batch - queued, perTenant);
      if (room <= 0) return;
      const found = await this.invoices.findManualReview(
        tenantId,
        since,
        room,
        age,
      );
      for (const invoice of found) {
        try {
          await this.queues.add(
            queueFor('nfse-reconciliation', invoice.environment),
            'reconcile',
            {
              invoiceId: invoice.id,
              tenantId: invoice.tenantId,
              companyId: invoice.companyId,
              review: 'sweep',
              autoDiscard: reviewedLongEnough(
                invoice.reviewSince,
                discardAfterHours,
                now,
              ),
            },
            {
              idempotencyKey: `review-sweep:${invoice.id}:${bucket}`,
              attempts: 1,
              removeOnComplete: true,
              removeOnFail: 100,
            },
          );
          queued += 1;
        } catch (error: unknown) {
          this.logger.error(
            { err: error, invoiceId: invoice.id },
            'Could not queue the manual review check',
          );
        }
      }
    });
    this.logger.log(
      { queued, batch, maxAgeDays, age },
      'Manual review sweep queued checks',
    );
  }
}
