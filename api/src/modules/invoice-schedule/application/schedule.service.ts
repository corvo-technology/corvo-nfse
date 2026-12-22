import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { IdempotencyConflictError } from '@/modules/invoice/domain/errors';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { recordSafely } from '@/shared/audit/record-safely';
import { validationExceptionFactory } from '@/shared/http/validation-pipe';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { InvoiceService } from '@/modules/invoice/application/invoice.service';
import {
  CreateInvoiceDto,
  InvoiceOptionsDto,
} from '@/modules/invoice/http/invoice.dto';
import { validateDto } from '@/shared/http/validate-dto';
import {
  SCHEDULE_NFE_PORT,
  type ScheduleNfePort,
} from './schedule-nfe.adapter';
import {
  InvoiceSchedule,
  ScheduleValidationError,
  type ScheduleKind,
  type ScheduleStatus,
  type UpdateScheduleInput,
} from '../domain/invoice-schedule';
import {
  InvoiceScheduleRepository,
  type SchedulePage,
  type ScheduleRun,
  type ScheduleListResult,
} from '../domain/invoice-schedule.repository';
import {
  ScheduleLimitError,
  ScheduleNotFoundError,
} from '../domain/schedule-errors';
import { type Frequency, todayInSaoPaulo } from '../domain/recurrence';

/** Active schedules per workspace: keeps the daily run bounded. */
export const MAX_ACTIVE_SCHEDULES = 200;
export const SCHEDULE_HORIZON_DAYS = 'SCHEDULE_HORIZON_DAYS';
export const SCHEDULE_INVOICE_PORT = 'SCHEDULE_INVOICE_PORT';

export type ScheduleInvoicePort = Pick<
  InvoiceService,
  'prepareEmissionInEnvironment'
>;

/** What the emission request says about scheduling, read from `options`. */
interface ScheduleOptions {
  type?: string;
  recurrence?: { frequency?: Frequency; endsOn?: string };
}

export interface ScheduleDraft {
  schedule: InvoiceSchedule;
  replay: boolean;
  requestHash: string;
}

export interface UpdateSchedulePatch {
  /** Fields of the invoice body to change (merged over what is stored). */
  invoice?: Record<string, unknown>;
  endsOn?: string | null;
  frequency?: Frequency;
  anchorOn?: string;
}

const KIND_BY_TYPE: Record<string, ScheduleKind> = {
  SCHEDULE: 'once',
  RECURRING: 'recurring',
};

/** The refusals that come from the company's certificate (expired, missing, invalid, wrong CNPJ). */
const CERTIFICATE_ERROR = /CERTIFICATE/i;
/** The most schedules one company can have paused: far above any real account. */
const RESUME_PAGE = { limit: 100, offset: 0 };

@Injectable()
export class ScheduleService {
  private readonly logger = new Logger(ScheduleService.name);

  constructor(
    private readonly repo: InvoiceScheduleRepository,
    @Inject(SCHEDULE_INVOICE_PORT)
    private readonly invoices: ScheduleInvoicePort,
    @Inject(SCHEDULE_HORIZON_DAYS) private readonly horizonDays: number,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly audit: AccountAuditRecorder,
    @Inject(SCHEDULE_NFE_PORT) private readonly nfe: ScheduleNfePort,
  ) {}

  /** Recorded after the write is committed, never inside the transaction. */
  private async record(
    action:
      | 'schedule.created'
      | 'schedule.paused'
      | 'schedule.resumed'
      | 'schedule.cancelled',
    schedule: InvoiceSchedule,
  ): Promise<InvoiceSchedule> {
    await recordSafely(this.audit, {
      tenantId: schedule.props.tenantId,
      environment: schedule.props.environment,
      action,
      target: { type: 'schedule', id: schedule.props.id },
    });
    return schedule;
  }

  /** `POST /invoices` with `options.type` SCHEDULE or RECURRING. */
  async createFromEmission(
    dto: CreateInvoiceDto,
    tenantId: string,
    authContext: AuthContext,
    now: Date = new Date(),
    idempotencyKey?: string,
  ): Promise<InvoiceSchedule> {
    const draft = await this.draftFromEmission(
      dto,
      tenantId,
      authContext,
      now,
      idempotencyKey,
    );
    if (draft.replay) return draft.schedule;
    return this.insertReplaying(
      draft.schedule,
      tenantId,
      executionEnvironment(authContext),
      idempotencyKey,
      draft.requestHash,
    );
  }

  /**
   * Everything `createFromEmission` checks, without saving: the schedule it would create, or
   * (`replay`) the one this idempotency key already created.
   */
  async draftFromEmission(
    dto: CreateInvoiceDto,
    tenantId: string,
    authContext: AuthContext,
    now: Date = new Date(),
    idempotencyKey?: string,
  ): Promise<ScheduleDraft> {
    const options: ScheduleOptions =
      (dto as { options?: ScheduleOptions }).options ?? {};
    const kind = KIND_BY_TYPE[options.type ?? ''];
    if (!kind)
      throw new ScheduleValidationError(
        'options.type',
        'invalid',
        'options.type must be SCHEDULE or RECURRING',
      );
    if (!/^\d{4}-\d{2}-\d{2}/.test(dto.competenceDate ?? ''))
      throw new ScheduleValidationError(
        'competenceDate',
        'invalid_date',
        'competenceDate must be a valid date',
      );
    const environment = executionEnvironment(authContext);
    const requestHash = hashRequest(dto);
    if (idempotencyKey) {
      const replay = await this.replayOf(
        tenantId,
        environment,
        idempotencyKey,
        requestHash,
      );
      if (replay) return { schedule: replay, replay: true, requestHash };
    }
    await this.assertRoomForOne(tenantId);

    const body = invoiceBody(dto);
    const companyId = await this.validate(body, tenantId, environment, now);
    const schedule = InvoiceSchedule.create(
      {
        tenantId,
        environment,
        companyId,
        kind,
        frequency: options.recurrence?.frequency ?? null,
        firstOn: dto.competenceDate.slice(0, 10),
        endsOn: options.recurrence?.endsOn ?? null,
        invoiceInput: { ...withoutCompanyTaxId(body), companyId },
        createdBy: authContext.authUserId ?? null,
        idempotencyKey: idempotencyKey ?? null,
        requestHash: idempotencyKey ? requestHash : null,
      },
      now,
      this.horizonDays,
    );
    return { schedule, replay: false, requestHash };
  }

  /**
   * `POST /invoices` with `type: "nfe"` and `options.type` SCHEDULE or RECURRING. The whole NF-e is
   * checked now, as `POST /invoices/validate` would, so a schedule never starts broken. `competenceDate`
   * is the day of the first run. The body is stored as sent (minus the scheduling fields).
   */
  async createNfeFromEmission(
    rawBody: Record<string, unknown>,
    tenantId: string,
    authContext: AuthContext,
    now: Date = new Date(),
    idempotencyKey?: string,
  ): Promise<InvoiceSchedule> {
    const draft = await this.draftNfeFromEmission(
      rawBody,
      tenantId,
      authContext,
      now,
      idempotencyKey,
    );
    if (draft.replay) return draft.schedule;
    return this.insertReplaying(
      draft.schedule,
      tenantId,
      executionEnvironment(authContext),
      idempotencyKey,
      draft.requestHash,
    );
  }

  /** `draftFromEmission` for an NF-e. */
  async draftNfeFromEmission(
    rawBody: Record<string, unknown>,
    tenantId: string,
    authContext: AuthContext,
    now: Date = new Date(),
    idempotencyKey?: string,
  ): Promise<ScheduleDraft> {
    const {
      type: _type,
      options: rawOptions,
      competenceDate,
      ...body
    } = rawBody;
    const options = await validateDto(InvoiceOptionsDto, rawOptions ?? {});
    const kind = KIND_BY_TYPE[options.type ?? ''];
    if (!kind)
      throw new ScheduleValidationError(
        'options.type',
        'invalid',
        'options.type must be SCHEDULE or RECURRING',
      );
    if (options.email !== undefined)
      throw new ScheduleValidationError(
        'options.email',
        'not_allowed',
        'For an NF-e use sendEmail in the body instead of options.email',
      );
    if (
      typeof competenceDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}/.test(competenceDate)
    )
      throw new ScheduleValidationError(
        'competenceDate',
        'invalid_date',
        'competenceDate must be the date of the first run (YYYY-MM-DD)',
      );
    const environment = executionEnvironment(authContext);
    const requestHash = hashRequest(rawBody);
    if (idempotencyKey) {
      const replay = await this.replayOf(
        tenantId,
        environment,
        idempotencyKey,
        requestHash,
      );
      if (replay) return { schedule: replay, replay: true, requestHash };
    }
    await this.assertRoomForOne(tenantId);

    const { companyId } = await this.nfe.validate(tenantId, environment, body);
    const schedule = InvoiceSchedule.create(
      {
        tenantId,
        environment,
        companyId,
        documentType: 'nfe',
        kind,
        frequency: options.recurrence?.frequency ?? null,
        firstOn: competenceDate.slice(0, 10),
        endsOn: options.recurrence?.endsOn ?? null,
        invoiceInput: body,
        createdBy: authContext.authUserId ?? null,
        idempotencyKey: idempotencyKey ?? null,
        requestHash: idempotencyKey ? requestHash : null,
      },
      now,
      this.horizonDays,
    );
    return { schedule, replay: false, requestHash };
  }

  private async insertReplaying(
    schedule: InvoiceSchedule,
    tenantId: string,
    environment: 'test' | 'live',
    idempotencyKey: string | undefined,
    requestHash: string,
  ): Promise<InvoiceSchedule> {
    try {
      await this.repo.insert(schedule);
    } catch (error) {
      // A concurrent request with the same key won the unique index: answer with its schedule.
      if (idempotencyKey && (error as { code?: string }).code === '23505') {
        const replay = await this.replayOf(
          tenantId,
          environment,
          idempotencyKey,
          requestHash,
        );
        if (replay) return replay;
      }
      throw error;
    }
    return this.record('schedule.created', schedule);
  }

  /** The schedule a previous request with this key created, or a conflict if the request differs. */
  private async replayOf(
    tenantId: string,
    environment: 'test' | 'live',
    key: string,
    requestHash: string,
  ): Promise<InvoiceSchedule | null> {
    const existing = await this.repo.findByIdempotencyKey(
      tenantId,
      environment,
      key,
    );
    if (!existing) return null;
    if (existing.props.requestHash !== requestHash)
      throw new IdempotencyConflictError(key);
    return existing;
  }

  async get(id: string, tenantId: string): Promise<InvoiceSchedule> {
    const schedule = await this.repo.findById(id, tenantId);
    if (!schedule) throw new ScheduleNotFoundError();
    return schedule;
  }

  list(
    tenantId: string,
    filter: {
      status?: ScheduleStatus;
      companyId?: string;
      environment?: 'test' | 'live';
      documentTypes?: Array<'nfse' | 'nfe'>;
    },
    page: SchedulePage,
  ): Promise<ScheduleListResult<InvoiceSchedule>> {
    return this.repo.list(tenantId, filter, page);
  }

  async runs(
    id: string,
    tenantId: string,
    page: SchedulePage,
  ): Promise<ScheduleListResult<ScheduleRun>> {
    await this.get(id, tenantId);
    return this.repo.listRuns(id, tenantId, page);
  }

  /**
   * Reads the schedule FOR UPDATE, changes it and saves it in one transaction. The daily run locks
   * the same row, so a change made at 09:00 waits for it and starts from what the run saved,
   * instead of overwriting it with a stale copy.
   */
  private mutate(
    id: string,
    tenantId: string,
    change: (schedule: InvoiceSchedule) => Promise<void> | void,
  ): Promise<InvoiceSchedule> {
    return runWithTenant(tenantId, () =>
      this.unitOfWork.execute(async () => {
        const schedule = await this.repo.findById(id, tenantId, {
          forUpdate: true,
        });
        if (!schedule) throw new ScheduleNotFoundError();
        await change(schedule);
        await this.repo.save(schedule);
        return schedule;
      }),
    );
  }

  async update(
    id: string,
    tenantId: string,
    patch: UpdateSchedulePatch,
    now: Date = new Date(),
  ): Promise<InvoiceSchedule> {
    return this.mutate(id, tenantId, (schedule) =>
      this.applyUpdate(schedule, tenantId, patch, now),
    );
  }

  /** `update` without saving: the schedule as it is and as it would be, after the same checks. */
  async draftUpdate(
    id: string,
    tenantId: string,
    patch: UpdateSchedulePatch,
    now: Date = new Date(),
  ): Promise<{ before: InvoiceSchedule; after: InvoiceSchedule }> {
    const before = await this.get(id, tenantId);
    const after = InvoiceSchedule.restore(before.props);
    await this.applyUpdate(after, tenantId, patch, now);
    return { before, after };
  }

  /** `resume` without saving. */
  async draftResume(
    id: string,
    tenantId: string,
    now: Date = new Date(),
  ): Promise<InvoiceSchedule> {
    const draft = InvoiceSchedule.restore((await this.get(id, tenantId)).props);
    await this.assertRoomForOne(tenantId);
    draft.resume(todayInSaoPaulo(now));
    return draft;
  }

  /** `cancel` without saving: the schedule that would be cancelled, as it is now. */
  async draftCancel(id: string, tenantId: string): Promise<InvoiceSchedule> {
    const schedule = await this.get(id, tenantId);
    InvoiceSchedule.restore(schedule.props).cancel();
    return schedule;
  }

  private async applyUpdate(
    schedule: InvoiceSchedule,
    tenantId: string,
    patch: UpdateSchedulePatch,
    now: Date,
  ): Promise<void> {
    const change: UpdateScheduleInput = {
      endsOn: patch.endsOn,
      frequency: patch.frequency,
      anchorOn: patch.anchorOn,
    };
    if (patch.invoice) {
      const merged = { ...schedule.props.invoiceInput, ...patch.invoice };
      if (schedule.props.documentType === 'nfe') {
        assertEditableNfePatch(patch.invoice);
        await this.nfe.validate(tenantId, schedule.props.environment, merged);
      } else {
        await assertEditableInvoicePatch(patch.invoice);
        await this.validate(merged, tenantId, schedule.props.environment, now);
      }
      change.invoiceInput = merged;
    }
    schedule.update(change, todayInSaoPaulo(now), this.horizonDays);
  }

  async pause(id: string, tenantId: string): Promise<InvoiceSchedule> {
    const schedule = await this.mutate(id, tenantId, (s) => s.pause());
    return this.record('schedule.paused', schedule);
  }

  async resume(
    id: string,
    tenantId: string,
    now: Date = new Date(),
  ): Promise<InvoiceSchedule> {
    const schedule = await this.mutate(id, tenantId, async (s) => {
      await this.assertRoomForOne(tenantId);
      s.resume(todayInSaoPaulo(now));
    });
    return this.record('schedule.resumed', schedule);
  }

  /**
   * A valid certificate was just saved for the company: puts back to work the schedules that paused
   * themselves (third failure in a row) because of the certificate. Those paused by hand, or by
   * another cause, and one-time schedules, stay paused. The cause is the error of the last attempt in the run log.
   * Returns how many were resumed; one that cannot be resumed never stops the others.
   */
  async resumeAfterCertificate(
    companyId: string,
    tenantId: string,
    environment: 'test' | 'live',
    now: Date = new Date(),
  ): Promise<number> {
    const { items } = await this.repo.list(
      tenantId,
      { status: 'paused', companyId, environment },
      RESUME_PAGE,
    );
    let resumed = 0;
    for (const paused of items) {
      if (paused.props.pauseReason !== 'failures') continue;
      // A one-time schedule paused for months would issue its note today, by surprise: the customer resumes it.
      if (paused.props.kind === 'once') continue;
      try {
        const { items: last } = await this.repo.listRuns(
          paused.props.id,
          tenantId,
          { limit: 1, offset: 0 },
        );
        if (!CERTIFICATE_ERROR.test(last[0]?.errorCode ?? '')) continue;
        await this.resume(paused.props.id, tenantId, now);
        resumed += 1;
      } catch (error) {
        this.logger.warn({
          event: 'invoice_schedule_resume_after_certificate_failed',
          scheduleId: paused.props.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return resumed;
  }

  async cancel(id: string, tenantId: string): Promise<InvoiceSchedule> {
    const schedule = await this.mutate(id, tenantId, (s) => s.cancel());
    return this.record('schedule.cancelled', schedule);
  }

  private async assertRoomForOne(tenantId: string): Promise<void> {
    if ((await this.repo.countActive(tenantId)) >= MAX_ACTIVE_SCHEDULES)
      throw new ScheduleLimitError(MAX_ACTIVE_SCHEDULES);
  }

  /**
   * The body is validated exactly like a normal emission, as if it were issued today.
   * Nothing is persisted. Returns the company the body resolves to.
   */
  private async validate(
    body: Record<string, unknown>,
    tenantId: string,
    environment: 'test' | 'live',
    now: Date,
  ): Promise<string> {
    const prepared = await this.invoices.prepareEmissionInEnvironment(
      { ...body, competenceDate: todayInSaoPaulo(now) } as CreateInvoiceDto,
      tenantId,
      environment,
    );
    return prepared.invoice.companyId;
  }
}

/** The invoice request minus what the schedule owns: dates and the scheduling options. */
function invoiceBody(dto: CreateInvoiceDto): Record<string, unknown> {
  const {
    competenceDate: _date,
    options,
    ...rest
  } = dto as unknown as {
    competenceDate: string;
    options?: Record<string, unknown>;
  } & Record<string, unknown>;
  const kept: Record<string, unknown> = { ...rest };
  if (options) {
    const { type: _type, recurrence: _recurrence, ...others } = options;
    if (Object.keys(others).length > 0) kept.options = others;
  }
  return kept;
}

function withoutCompanyTaxId(
  body: Record<string, unknown>,
): Record<string, unknown> {
  const { companyTaxId: _taxId, ...rest } = body;
  return rest;
}

/** Fields the schedule itself owns: the PATCH body may not touch them. */
const OWNED_BY_THE_SCHEDULE = [
  'companyId',
  'companyTaxId',
  'competenceDate',
] as const;

/** Same rule for an NF-e; the rest of the patch is judged by the NF-e validation of the merged body. */
function assertEditableNfePatch(patch: Record<string, unknown>): void {
  for (const key of ['companyId', 'type', 'options', 'competenceDate'])
    if (patch[key] !== undefined)
      throw new ScheduleValidationError(
        `invoice.${key}`,
        'not_allowed',
        `invoice.${key} cannot be changed on a schedule`,
      );
}

/**
 * The part of the invoice a PATCH may change: shaped like a normal emission (so a malformed body
 * is a 4xx, not a crash further down) and never the company, the dates or the scheduling options.
 */
async function assertEditableInvoicePatch(
  patch: Record<string, unknown>,
): Promise<void> {
  for (const key of OWNED_BY_THE_SCHEDULE)
    if (patch[key] !== undefined)
      throw new ScheduleValidationError(
        `invoice.${key}`,
        'not_allowed',
        `invoice.${key} cannot be changed on a schedule`,
      );
  const options = patch.options;
  if (options && typeof options === 'object')
    for (const key of ['type', 'recurrence'])
      if ((options as Record<string, unknown>)[key] !== undefined)
        throw new ScheduleValidationError(
          `invoice.options.${key}`,
          'not_allowed',
          `invoice.options.${key} cannot be changed on a schedule`,
        );
  // Only the fields the PATCH carries: a stored body made through MCP legitimately lacks fields
  // the emission inherits from the company (e.g. service.code), so the rest is not judged here.
  const errors = (
    await validate(plainToInstance(CreateInvoiceDto, patch))
  ).filter((error) => Object.keys(patch).includes(error.property));
  if (errors.length > 0) throw validationExceptionFactory(errors);
}

/** Same request, same hash: keys sorted at every level so field order never matters. */
function hashRequest(dto: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      );
    return value;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(dto)))
    .digest('hex');
}
