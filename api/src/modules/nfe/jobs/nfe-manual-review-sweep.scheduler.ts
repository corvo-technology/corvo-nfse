import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { OutboxService } from '@/modules/invoice/application/outbox.service';
import { reviewedLongEnough } from '@/modules/invoice/jobs/manual-review-sweep.scheduler';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { manualReviewSweepMessage } from '../application/nfe-messages';
import { INfeDocumentRepository } from '../domain/nfe-document.repository';

const INTERVAL_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

/**
 * Every 30 minutes, asks the SEFAZ (by access key) about the NF-e and NFC-e parked in manual review,
 * in both environments and for every workspace. Each note becomes one `nfe.manual_review_sweep`
 * message; the look goes through the per-state circuit breaker like any other. It never sends the
 * XML again. After `MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS` in review, a SEFAZ that answers 217 (it
 * never had the key) ends the note. Notes past the age limit are still looked at, once a day.
 */
@Injectable()
export class NfeManualReviewSweepScheduler {
  private readonly logger = new Logger(NfeManualReviewSweepScheduler.name);

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    @Inject(INfeDocumentRepository)
    private readonly documents: INfeDocumentRepository,
    private readonly outbox: OutboxService,
    private readonly config: ConfigService,
  ) {}

  @Cron('*/30 * * * *')
  async handle(): Promise<void> {
    if (!this.enabled()) return;
    await observeScheduledTask('nfe.manual-review-sweep', () =>
      this.run('recent'),
    );
  }

  @Cron('40 6 * * *')
  async handleOld(): Promise<void> {
    if (!this.enabled()) return;
    await observeScheduledTask('nfe.manual-review-sweep-old', () =>
      this.run('old'),
    );
  }

  private enabled(): boolean {
    return this.config.get<boolean>('MANUAL_REVIEW_SWEEP_ENABLED') ?? true;
  }

  async run(age: 'recent' | 'old'): Promise<number> {
    const batch = this.config.get<number>('MANUAL_REVIEW_SWEEP_BATCH') ?? 50;
    const perTenant =
      this.config.get<number>('MANUAL_REVIEW_SWEEP_PER_TENANT') ?? 10;
    const maxAgeDays =
      this.config.get<number>('MANUAL_REVIEW_SWEEP_MAX_AGE_DAYS') ?? 30;
    const discardAfterHours =
      this.config.get<number>('MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS') ?? 24;
    const now = Date.now();
    const since = new Date(now - maxAgeDays * DAY_MS);
    const bucket =
      age === 'old'
        ? `d${Math.floor(now / DAY_MS)}`
        : Math.floor(now / INTERVAL_MS);
    let queued = 0;
    await this.discovery.visit('nfe-manual-review-sweep', async (tenantId) => {
      const room = Math.min(batch - queued, perTenant);
      if (room <= 0) return;
      const found = await this.documents.findManualReview(
        tenantId,
        since,
        room,
        age,
      );
      for (const doc of found) {
        try {
          // The same message key is one look: a repeated insert answers false and changes nothing.
          await this.outbox.enqueue(
            manualReviewSweepMessage(
              doc,
              bucket,
              reviewedLongEnough(doc.reviewSince, discardAfterHours, now),
            ),
          );
          queued += 1;
        } catch (error: unknown) {
          this.logger.error(
            { err: error, documentId: doc.id },
            'Could not queue the manual review look',
          );
        }
      }
    });
    this.logger.log(
      { queued, batch, maxAgeDays, age },
      'NF-e manual review sweep queued looks',
    );
    return queued;
  }
}
