import { computeTotals, type TotalsItem } from '@/modules/nfe/domain/totals';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { captureRuntimeException } from '@/infra/observability/sentry-reporter';
import { recordSafely } from '@/shared/audit/record-safely';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { InvoiceLifecycleService } from '@/modules/invoice/application/invoice-lifecycle.service';
import type { BatchSubmitEntry } from '@/modules/invoice/application/invoice-lifecycle.service';
import { toBatchItemError } from '@/modules/invoice/application/invoice-batch-error';
import { IdempotencyConflictError } from '@/modules/invoice/domain/errors';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '@/modules/invoice/domain/invoice.repository';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import type { InvoiceSchedule } from '../domain/invoice-schedule';
import {
  InvoiceScheduleRepository,
  type NewScheduleRun,
} from '../domain/invoice-schedule.repository';
import {
  ScheduleFailureNotifier,
  type FailedScheduleItem,
} from '../domain/schedule-failure.notifier';
import {
  SCHEDULE_NFE_PORT,
  type ScheduleNfePort,
} from './schedule-nfe.adapter';
import {
  MAX_ACTIVE_SCHEDULES,
  SCHEDULE_INVOICE_PORT,
  type ScheduleInvoicePort,
} from './schedule.service';

export const SCHEDULE_TENANT_PAGE_SIZE = 'SCHEDULE_TENANT_PAGE_SIZE';

export interface RunSummary {
  issued: number;
  failed: number;
  paused: number;
  /** Tenants whose run was rolled back by an unexpected error. */
  errors: number;
}

type Step =
  | {
      schedule: InvoiceSchedule;
      occurrenceOn: string;
      state: 'ready';
      entry: BatchSubmitEntry;
      key: string;
    }
  | {
      schedule: InvoiceSchedule;
      occurrenceOn: string;
      state: 'issued';
      invoiceId: string;
      /** Set when this run created the note (not when it found one an earlier attempt made). */
      created?: CreatedNote;
    }
  | {
      schedule: InvoiceSchedule;
      occurrenceOn: string;
      state: 'failed';
      code: string;
      message: string;
    };

/** What the account history keeps about a note a schedule created. */
interface CreatedNote {
  scheduleId: string;
  environment: 'test' | 'live';
  invoiceId: string;
  label: string;
  occurrenceOn: string;
  amount: number | null;
}

interface TenantOutcome {
  issued: number;
  created: CreatedNote[];
  failed: FailedScheduleItem[];
  paused: FailedScheduleItem[];
}

const IDEMPOTENCY_CONFLICT = 'ERROR_IDEMPOTENCY_CONFLICT';

@Injectable()
export class ScheduleRunner {
  private readonly logger = new Logger(ScheduleRunner.name);

  constructor(
    private readonly repo: InvoiceScheduleRepository,
    @Inject(SCHEDULE_INVOICE_PORT)
    private readonly invoices: ScheduleInvoicePort,
    @Inject(InvoiceLifecycleService)
    private readonly lifecycle: Pick<InvoiceLifecycleService, 'submitBatch'>,
    @Inject(INVOICE_REPOSITORY)
    private readonly invoiceRepo: Pick<
      IInvoiceRepository,
      'findByIdempotencyKey'
    >,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly notifier: ScheduleFailureNotifier,
    private readonly audit: AccountAuditRecorder,
    @Inject(SCHEDULE_NFE_PORT) private readonly nfe: ScheduleNfePort,
    @Optional()
    @Inject(SCHEDULE_TENANT_PAGE_SIZE)
    private readonly pageSize: number = 500,
  ) {}

  /** Turns every schedule due on `today` (or earlier) into a note. One transaction per tenant. */
  async runDue(today: string): Promise<RunSummary> {
    const summary: RunSummary = { issued: 0, failed: 0, paused: 0, errors: 0 };
    let after: string | undefined;
    for (;;) {
      const tenants = await this.repo.listDueTenantIds(
        today,
        this.pageSize,
        after,
      );
      for (const tenantId of tenants) {
        try {
          const outcome = await this.runTenant(tenantId, today);
          summary.issued += outcome.issued;
          summary.failed += outcome.failed.length + outcome.paused.length;
          summary.paused += outcome.paused.length;
        } catch (error) {
          summary.errors += 1;
          captureRuntimeException(error, 'api', 'invoice_schedule_tenant_run');
          this.logger.error({
            event: 'invoice_schedule_tenant_run_failed',
            tenantId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      if (tenants.length < this.pageSize) break;
      after = tenants[tenants.length - 1];
    }
    return summary;
  }

  private async runTenant(
    tenantId: string,
    today: string,
  ): Promise<TenantOutcome> {
    // The tenant scope wraps the transaction: the RLS settings are applied when the connection is acquired.
    const outcome = await runWithTenant(tenantId, () =>
      this.unitOfWork.execute(() => this.process(tenantId, today)),
    );
    await this.recordHistory(tenantId, outcome.created);
    await this.notify(tenantId, outcome);
    return outcome;
  }

  /** Everything here commits or rolls back together: the notes, the schedules' next dates and the log. */
  private async process(
    tenantId: string,
    today: string,
  ): Promise<TenantOutcome> {
    const claimed = (
      await this.repo.claimDueForTenant(tenantId, today, MAX_ACTIVE_SCHEDULES)
    ).filter((schedule) => schedule.isRunnable);

    const steps: Step[] = [];
    for (const schedule of claimed)
      steps.push(await this.prepare(schedule, tenantId, today));

    const ready = steps.filter(
      (step): step is Extract<Step, { state: 'ready' }> =>
        step.state === 'ready',
    );
    const outcomes = ready.length
      ? await this.lifecycle.submitBatch(
          tenantId,
          ready.map((step) => step.entry),
        )
      : [];
    const settled = new Map<InvoiceSchedule, Step>();
    for (const [index, step] of ready.entries()) {
      const outcome = outcomes[index];
      if (outcome?.ok) {
        const { invoice } = step.entry;
        settled.set(step.schedule, {
          schedule: step.schedule,
          occurrenceOn: step.occurrenceOn,
          state: 'issued',
          invoiceId: outcome.replayed?.id ?? invoice.id,
          ...(outcome.replayed
            ? {}
            : {
                created: {
                  scheduleId: step.schedule.props.id,
                  environment: step.schedule.props.environment,
                  invoiceId: invoice.id,
                  label: invoice.customerSnapshot?.name ?? 'Consumidor',
                  occurrenceOn: step.occurrenceOn,
                  amount:
                    typeof invoice.amount === 'number' ? invoice.amount : null,
                },
              }),
        });
      } else if (outcome?.code === IDEMPOTENCY_CONFLICT)
        settled.set(step.schedule, await this.alreadyCreated(step, tenantId));
      else
        settled.set(step.schedule, {
          schedule: step.schedule,
          occurrenceOn: step.occurrenceOn,
          state: 'failed',
          code: outcome?.code ?? 'ERROR_INTERNAL',
          message: outcome?.message ?? 'Item was not saved',
        });
    }

    const result: TenantOutcome = {
      issued: 0,
      created: [],
      failed: [],
      paused: [],
    };
    // From the log, not from the schedule's counter: that one resets on pause/resume and edits.
    // One query for every schedule of the tenant, and one INSERT for their runs.
    const finals = steps.map((step) => settled.get(step.schedule) ?? step);
    const attempts = await this.repo.nextAttempts(
      tenantId,
      finals.map((final) => ({
        scheduleId: final.schedule.props.id,
        occurrenceOn: final.occurrenceOn,
      })),
    );
    const runs: NewScheduleRun[] = [];
    for (const final of finals) {
      const { schedule } = final;
      const attempt =
        attempts.get(`${schedule.props.id}:${final.occurrenceOn}`) ?? 1;
      const base = {
        tenantId,
        scheduleId: schedule.props.id,
        occurrenceOn: final.occurrenceOn,
        ranOn: today,
        attempt,
      };
      if (final.state === 'issued') {
        schedule.recordIssued(today);
        runs.push({
          ...base,
          outcome: 'issued',
          invoiceId: final.invoiceId,
          errorCode: null,
          errorMessage: null,
        });
        result.issued += 1;
        if (final.created) result.created.push(final.created);
      } else if (final.state === 'failed') {
        const { paused } = schedule.recordFailure(today);
        runs.push({
          ...base,
          outcome: 'failed',
          invoiceId: null,
          errorCode: final.code,
          errorMessage: final.message,
        });
        (paused ? result.paused : result.failed).push({
          schedule,
          code: final.code,
          reason: final.message,
        });
      }
      await this.repo.save(schedule);
    }
    await this.repo.addRuns(tenantId, runs);
    return result;
  }

  /** Validates the body as a normal emission of today and builds the invoice, without saving it. */
  private async prepare(
    schedule: InvoiceSchedule,
    tenantId: string,
    today: string,
  ): Promise<Step> {
    const occurrenceOn = schedule.props.nextRunOn ?? today;
    const key = `schedule:${schedule.props.id}:${occurrenceOn}`;
    if (schedule.props.documentType === 'nfe')
      return this.issueNfe(schedule, tenantId, occurrenceOn, key);
    try {
      const prepared = await this.invoices.prepareEmissionInEnvironment(
        {
          ...schedule.props.invoiceInput,
          competenceDate: today,
        } as CreateInvoiceDto,
        tenantId,
        schedule.props.environment,
        key,
        undefined,
        // Who created the schedule authorized every note it issues (decision P5).
        schedule.props.createdBy
          ? { type: 'user', id: schedule.props.createdBy }
          : { type: 'system', id: null },
      );
      if (prepared.kind === 'replay')
        return {
          schedule,
          occurrenceOn,
          state: 'issued',
          invoiceId: prepared.invoice.id,
        };
      return {
        schedule,
        occurrenceOn,
        state: 'ready',
        key,
        entry: {
          invoice: prepared.invoice,
          event: prepared.event,
          requestHash: prepared.requestHash,
        },
      };
    } catch (error) {
      if (error instanceof IdempotencyConflictError)
        return this.alreadyCreated({ schedule, occurrenceOn, key }, tenantId);
      const item = toBatchItemError(error);
      // Anything unexpected must abort this tenant's transaction, not hide as a failed attempt.
      if (!item) throw error;
      return {
        schedule,
        occurrenceOn,
        state: 'failed',
        code: item.code,
        message: item.message,
      };
    }
  }

  /**
   * An NF-e is accepted right here: the intake validates it as a normal emission, charges the credit
   * (live) and queues it for the SEFAZ, all inside this tenant's transaction. The key is the schedule
   * and the occurrence, so a retry or a restart finds the note it already created instead of making
   * another. A SEFAZ that is down is not a failure here: the worker sends the queued note later.
   * A refusal (invalid note, company not ready, production closed, no credits) counts as a failed
   * attempt: the third one in a row pauses the schedule and warns the workspace.
   */
  private async issueNfe(
    schedule: InvoiceSchedule,
    tenantId: string,
    occurrenceOn: string,
    key: string,
  ): Promise<Step> {
    try {
      const { id } = await this.nfe.issue(
        tenantId,
        schedule.props.environment,
        schedule.props.invoiceInput,
        key,
      );
      return {
        schedule,
        occurrenceOn,
        state: 'issued',
        invoiceId: id,
        created: {
          scheduleId: schedule.props.id,
          environment: schedule.props.environment,
          invoiceId: id,
          ...nfeHistoryLabel(schedule.props.invoiceInput),
          occurrenceOn,
        },
      };
    } catch (error) {
      const item = toBatchItemError(error);
      if (!item) throw error;
      return {
        schedule,
        occurrenceOn,
        state: 'failed',
        code: item.code,
        message: item.message,
      };
    }
  }

  /**
   * The key of this occurrence was already used with another day's competence: the note of an earlier
   * attempt exists. Count it as issued instead of creating a second one.
   */
  private async alreadyCreated(
    step: { schedule: InvoiceSchedule; occurrenceOn: string; key: string },
    tenantId: string,
  ): Promise<Step> {
    const existing = await this.invoiceRepo.findByIdempotencyKey(
      step.key,
      tenantId,
      step.schedule.props.environment,
    );
    if (existing)
      return {
        schedule: step.schedule,
        occurrenceOn: step.occurrenceOn,
        state: 'issued',
        invoiceId: existing.id,
      };
    return {
      schedule: step.schedule,
      occurrenceOn: step.occurrenceOn,
      state: 'failed',
      code: IDEMPOTENCY_CONFLICT,
      message: 'Idempotency key was used with a different payload',
    };
  }

  /**
   * After the commit, like the notes issued from the panel or the API: one `invoice.issued` per note,
   * with the schedule as the actor. A failure to write the history never undoes the run.
   */
  private async recordHistory(
    tenantId: string,
    created: CreatedNote[],
  ): Promise<void> {
    for (const note of created)
      await recordSafely(this.audit, {
        tenantId,
        environment: note.environment,
        action: 'invoice.issued',
        actor: { type: 'schedule', id: note.scheduleId },
        target: { type: 'invoice', id: note.invoiceId, label: note.label },
        metadata: {
          occurrence_on: note.occurrenceOn,
          ...(note.amount !== null ? { amount: note.amount } : {}),
        },
      });
  }

  /** After the commit. A notifier failure never undoes the run. The test environment never e-mails. */
  private async notify(
    tenantId: string,
    outcome: TenantOutcome,
  ): Promise<void> {
    const live = (item: FailedScheduleItem) =>
      item.schedule.props.environment === 'live';
    const retry = outcome.failed.filter(live);
    try {
      if (retry.length > 0) await this.notifier.retryNotice(tenantId, retry);
    } catch (error) {
      this.logNotifyFailure(tenantId, error);
    }
    for (const item of outcome.paused.filter(live)) {
      try {
        await this.notifier.paused(item);
      } catch (error) {
        this.logNotifyFailure(tenantId, error);
      }
    }
  }

  private logNotifyFailure(tenantId: string, error: unknown): void {
    this.logger.warn({
      event: 'invoice_schedule_notification_failed',
      tenantId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** The recipient's name and the note's total (items summed, in reais) for the history; falls back to the nameless consumer. */
function nfeHistoryLabel(input: Record<string, unknown>): {
  label: string;
  amount: number | null;
} {
  const recipient = input.recipient as { name?: unknown } | undefined;
  const label =
    typeof recipient?.name === 'string' && recipient.name.trim()
      ? recipient.name
      : 'Consumidor';
  let amount: number | null = null;
  try {
    if (Array.isArray(input.items) && input.items.length > 0)
      amount = computeTotals(input.items as TotalsItem[]).vNF / 100;
  } catch {
    // An item the validator already accepted but we cannot sum: the history just omits the amount.
  }
  return { label, amount };
}
