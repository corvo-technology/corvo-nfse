import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { NfseWorkflowService } from '../application/nfse-workflow.service';
import {
  OUTBOX_REPOSITORY,
  type IOutboxRepository,
} from '../domain/outbox.repository';

/** An invoice still `queued` after this long lost its way between intake and the emission queue. */
export const STALLED_REVIVE_MIN_AGE_MS = 30 * 60_000;
/** Past this age it is no longer issued automatically: a person decides (manual review). */
export const STALLED_REVIVE_MAX_AGE_MS = 48 * 3_600_000;
/** Most invoices handled per run, so a big backlog never turns into a burst to the portal. */
const MAX_PER_RUN = 100;

export const ABANDONED_QUEUE_REASON =
  "Nota ficou parada na fila por mais de 2 dias e não foi enviada. Confira se ainda deve ser emitida e use 'tentar de novo' ou descarte.";

/**
 * Every 10 minutes, handles the invoices stuck in `queued`: their outbox message is dead (the relay
 * gave up) or finished while the queue job was lost.
 * - Stuck for up to 48 hours: put back in line (the handlers are idempotent, so reviving one that
 *   only waits its turn changes nothing).
 * - Stuck for longer: never issued on its own, sent to manual review for a person to decide.
 * Scheduled invoices keep a pending message and are not due early, so they are never touched.
 */
@Injectable()
export class StalledQueuedRecoveryScheduler {
  private readonly logger = new Logger(StalledQueuedRecoveryScheduler.name);

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    @Inject(OUTBOX_REPOSITORY) private readonly outbox: IOutboxRepository,
    private readonly workflow: NfseWorkflowService,
  ) {}

  @Cron('*/10 * * * *')
  async handle(): Promise<void> {
    await observeScheduledTask('invoice.stalled-queued-recovery', () =>
      this.run(),
    );
  }

  async run(): Promise<{ revived: number; sentToReview: number }> {
    let revived = 0;
    let sentToReview = 0;
    const now = Date.now();
    const olderThan = new Date(now - STALLED_REVIVE_MIN_AGE_MS);
    const newerThan = new Date(now - STALLED_REVIVE_MAX_AGE_MS);
    await this.discovery.visit('stalled-queued', async (tenantId) => {
      const room = MAX_PER_RUN - revived - sentToReview;
      if (room <= 0) return;
      revived += await this.outbox.reviveStalledInvoices(
        tenantId,
        { olderThan, newerThan },
        room,
      );
      const left = MAX_PER_RUN - revived - sentToReview;
      if (left <= 0) return;
      const abandoned = await this.outbox.findAbandonedInvoiceIds(
        tenantId,
        newerThan,
        left,
      );
      for (const invoiceId of abandoned)
        if (
          await this.workflow.sendAbandonedToReview(
            invoiceId,
            tenantId,
            ABANDONED_QUEUE_REASON,
          )
        )
          sentToReview += 1;
    });
    if (revived > 0 || sentToReview > 0)
      this.logger.warn(
        { revived, sentToReview },
        'Handled invoices stuck in queued',
      );
    return { revived, sentToReview };
  }
}
