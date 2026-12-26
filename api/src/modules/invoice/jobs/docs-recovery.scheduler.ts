import { QUEUE_RETENTION } from '@/infra/redis/queue-retention';
import { queueFor, queuesHolding } from '@/infra/redis/queue-routing';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TenantWorkDiscovery } from '@/infra/persistence/typeorm/tenant-work-discovery';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '../domain/invoice.repository';
import {
  FISCAL_RECONCILIATION_REPOSITORY,
  type IFiscalReconciliationRepository,
} from '../domain/fiscal/reconciliation/fiscal-reconciliation.repository';
import {
  isPendingJobState,
  reconciliationJobKey,
  reconciliationJobKeys,
} from '../application/reconciliation-job';
import { BullmqQueueService } from '@/infra/redis/bullmq-queue.service';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';

const QUEUE_NAME = 'nfse-doc-prep' as const;
const JOB_NAME = 'prepare';
const RECONCILE_QUEUE_NAME = 'nfse-fiscal-reconcile';
const RECONCILE_JOB_NAME = 'reconcile';
const DEFAULT_MAX_PER_RUN = 50;
const JITTER_MAX_MS = 200;
/** One run gives each tenant at most 1/SLICES_PER_RUN of its budget. */
const SLICES_PER_RUN = 5;
/** Documents still missing this long after authorization are not retried any more. */
const DOC_PREP_GIVE_UP_MS = 7 * 24 * 60 * 60 * 1000;
const docPrepJobKey = (invoiceId: string): string => `doc-prep:${invoiceId}`;

@Injectable()
export class DocsRecoveryScheduler {
  private readonly logger = new Logger(DocsRecoveryScheduler.name);

  /** Where the next run starts in the list of tenants (this process only; a restart starts over). */
  private cursor = 0;

  constructor(
    private readonly discovery: TenantWorkDiscovery,
    @Inject(INVOICE_REPOSITORY)
    private readonly invoiceRepo: IInvoiceRepository,
    private readonly queueService: BullmqQueueService,
    @Inject(FISCAL_RECONCILIATION_REPOSITORY)
    private readonly reconciliations: IFiscalReconciliationRepository,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /** Most items re-queued per run, so a backlog never turns into a burst to the government. */
  private get maxPerRun(): number {
    return (
      this.config?.get<number>('docsRecovery.maxPerRun') ?? DEFAULT_MAX_PER_RUN
    );
  }

  /** A small random pause between items spreads the jobs over time. */
  private async jitter(): Promise<void> {
    await new Promise((resolve) =>
      setTimeout(resolve, Math.floor(Math.random() * JITTER_MAX_MS)),
    );
  }

  private async hasPendingReconciliation(
    invoiceId: string,
    environment: ExecutionEnvironment,
  ): Promise<boolean> {
    // A test chain started before the queues were split may still sit in the old shared queue.
    for (const queue of queuesHolding('nfse-reconciliation', environment))
      for (const key of reconciliationJobKeys(invoiceId)) {
        const state = await this.queueService.getJobStatus(
          queue,
          key.replace(/:/g, '_'),
        );
        if (isPendingJobState(state)) return true;
      }
    return false;
  }

  @Cron('*/5 * * * *')
  async handle(): Promise<void> {
    await observeScheduledTask('invoice.docs-recovery', () => this.recover());
  }

  private async recover(): Promise<void> {
    // One budget for the whole run (all tenants, all three kinds of work). Each tenant may use
    // only a slice of it, and the next run starts where this one stopped, so one tenant with a
    // big backlog cannot starve the others.
    let budget = this.maxPerRun;
    const slice = Math.max(1, Math.ceil(this.maxPerRun / SLICES_PER_RUN));
    const tenants = await this.tenantsWithWork();
    const first = tenants.length ? this.cursor % tenants.length : 0;
    let visited = 0;
    for (const tenantId of [
      ...tenants.slice(first),
      ...tenants.slice(0, first),
    ]) {
      if (budget <= 0) break;
      visited++;
      budget -= await runWithTenant(tenantId, () =>
        this.recoverTenant(tenantId, Math.min(budget, slice)),
      );
    }
    this.cursor = first + visited;
  }

  private async tenantsWithWork(): Promise<string[]> {
    const tenants: string[] = [];
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const page = await this.discovery.discover('invoice-recovery', after);
      tenants.push(...page);
      if (page.length < 100) return tenants;
      after = page[page.length - 1];
    }
  }

  /** Recovers one tenant with at most `allowance` jobs; returns how many it used. */
  private async recoverTenant(
    tenantId: string,
    allowance: number,
  ): Promise<number> {
    let budget = allowance;
    {
      const cutoff = new Date(Date.now() - 5 * 60 * 1000);
      // queued invoices are owned by the outbox (also protects SCHEDULE invoices from early emission).
      const fiscal = (
        await this.invoiceRepo.findPendingReconciliation(
          tenantId,
          cutoff,
          budget,
        )
      ).slice(0, budget);
      for (const i of fiscal) {
        if (budget <= 0) break;
        try {
          // One reconciliation chain per invoice: while one is queued, delayed or running, recovery waits.
          if (await this.hasPendingReconciliation(i.id, i.environment))
            continue;
          await this.jitter();
          await this.queueService.add(
            queueFor('nfse-reconciliation', i.environment),
            'recover',
            {
              invoiceId: i.id,
              tenantId: i.tenantId,
              companyId: i.companyId,
              attemptCount: 0,
            },
            {
              idempotencyKey: reconciliationJobKey(i.id, 0),
              attempts: 5,
              backoffMs: 30000,
              removeOnComplete: true,
              removeOnFail: true,
            },
          );
          budget--;
        } catch (err) {
          this.logger.error(
            `Failed to re-enqueue reconciliation for invoice ${i.id}:`,
            err,
          );
        }
      }
      const pending =
        budget > 0
          ? (
              await this.invoiceRepo.findAuthorizedWithoutDocuments(
                tenantId,
                cutoff,
                budget,
                // Older than this the preparation is given up: it would only fail again.
                new Date(Date.now() - DOC_PREP_GIVE_UP_MS),
              )
            ).slice(0, budget)
          : [];

      for (const { id, tenantId, companyId, environment } of pending) {
        if (budget <= 0) break;
        try {
          // One doc-prep job per invoice: while one is queued, delayed or running, recovery waits.
          const state = await this.queueService.getJobStatus(
            queueFor(QUEUE_NAME, environment),
            docPrepJobKey(id).replace(/:/g, '_'),
          );
          if (isPendingJobState(state)) continue;
          await this.jitter();
          await this.queueService.add(
            queueFor(QUEUE_NAME, environment),
            JOB_NAME,
            { invoiceId: id, tenantId, companyId },
            {
              idempotencyKey: docPrepJobKey(id),
              attempts: 5,
              backoffMs: 10_000,
              // The job id is now an idempotency key: a finished job must not block the next try.
              removeOnComplete: true,
              removeOnFail: true,
            },
          );
          budget--;
          this.logger.log(`Re-enqueued doc-prep for invoice ${id}`);
        } catch (err) {
          this.logger.error(
            `Failed to re-enqueue doc-prep for invoice ${id}:`,
            err,
          );
        }
      }

      if (pending.length > 0) {
        this.logger.log(
          `Recovered ${pending.length} pending document preparations`,
        );
      }

      // Only authorized invoices carrying a fiscal snapshot and no
      // reconciliation row come back here (the repository filters queued work).
      const withoutReconciliation =
        budget > 0
          ? (
              await this.reconciliations.findAuthorizedWithoutReconciliation(
                tenantId,
                cutoff,
                budget,
              )
            ).slice(0, budget)
          : [];

      for (const { id, tenantId, companyId } of withoutReconciliation) {
        if (budget <= 0) break;
        await this.jitter();
        try {
          await this.queueService.add(
            RECONCILE_QUEUE_NAME,
            RECONCILE_JOB_NAME,
            { invoiceId: id, tenantId, companyId },
            {
              idempotencyKey: `fiscal-reconcile:${id}`,
              attempts: 5,
              backoffMs: 10_000,
              ...QUEUE_RETENTION['nfse-fiscal-reconcile'],
            },
          );
          budget--;
          this.logger.log(
            `Re-enqueued fiscal reconciliation for invoice ${id}`,
          );
        } catch (err) {
          this.logger.error(
            `Failed to re-enqueue fiscal reconciliation for invoice ${id}:`,
            err,
          );
        }
      }

      if (withoutReconciliation.length > 0) {
        this.logger.log(
          `Recovered ${withoutReconciliation.length} pending fiscal reconciliations`,
        );
      }
    }
    return allowance - budget;
  }
}
