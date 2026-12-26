import { Injectable } from '@nestjs/common';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import { MeiLimitService } from '@/modules/mei-limit/application/mei-limit.service';
import type { MeiWarning } from '@/modules/mei-limit/domain/mei-limit';
import { InvoiceService } from '@/modules/invoice/application/invoice.service';
import type { Invoice } from '@/modules/invoice/domain/invoice';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import {
  InvoiceSchedule,
  ScheduleValidationError,
} from '../domain/invoice-schedule';
import { ScheduleService } from './schedule.service';

export type EmissionResult =
  /** `warnings`: the MEI limit would be passed with this note (it is issued anyway). */
  | { kind: 'invoice'; invoice: Invoice; warnings?: MeiWarning[] }
  | { kind: 'schedule'; schedule: InvoiceSchedule };

/**
 * One entry point for `POST /invoices` and the MCP tool: IMMEDIATE issues a note as always,
 * SCHEDULE and RECURRING create a schedule instead (the note only exists when it runs).
 */
@Injectable()
export class EmissionRouterService {
  constructor(
    private readonly invoices: InvoiceService,
    private readonly schedules: ScheduleService,
    private readonly meiLimit: MeiLimitService,
  ) {}

  /** `type: "nfe"` with SCHEDULE or RECURRING: a schedule that issues an NF-e on each run. */
  scheduleNfe(
    body: Record<string, unknown>,
    tenantId: string,
    authContext: AuthContext,
    idempotencyKey?: string,
  ): Promise<InvoiceSchedule> {
    return this.schedules.createNfeFromEmission(
      body,
      tenantId,
      authContext,
      undefined,
      idempotencyKey,
    );
  }

  /**
   * What `emit` would do, without saving, numbering or charging anything. `replay` says this
   * idempotency key already issued it.
   */
  async preview(
    dto: CreateInvoiceDto,
    tenantId: string,
    authContext: AuthContext,
    idempotencyKey?: string,
  ): Promise<EmissionResult & { replay: boolean }> {
    const options = dto.options;
    if (options?.type === 'SCHEDULE' || options?.type === 'RECURRING') {
      const draft = await this.schedules.draftFromEmission(
        dto,
        tenantId,
        authContext,
        undefined,
        idempotencyKey,
      );
      return {
        kind: 'schedule',
        schedule: draft.schedule,
        replay: draft.replay,
      };
    }
    this.assertNoRecurrence(options);
    const prepared = await this.invoices.prepareEmission(
      dto,
      tenantId,
      authContext,
      idempotencyKey,
    );
    const invoice = prepared.invoice;
    const warnings =
      prepared.kind === 'replay'
        ? []
        : await this.meiLimit.warningsFor(
            tenantId,
            executionEnvironment(authContext),
            invoice.companyId,
            invoice.amount,
          );
    return {
      kind: 'invoice',
      invoice,
      replay: prepared.kind === 'replay',
      ...(warnings.length > 0 && { warnings }),
    };
  }

  private assertNoRecurrence(options: CreateInvoiceDto['options']): void {
    if (options?.recurrence)
      throw new ScheduleValidationError(
        'options.recurrence',
        'not_allowed',
        'options.recurrence is only allowed when options.type is RECURRING',
      );
  }

  /** `scheduleNfe` without saving. */
  previewScheduleNfe(
    body: Record<string, unknown>,
    tenantId: string,
    authContext: AuthContext,
    idempotencyKey?: string,
  ) {
    return this.schedules.draftNfeFromEmission(
      body,
      tenantId,
      authContext,
      undefined,
      idempotencyKey,
    );
  }

  async emit(
    dto: CreateInvoiceDto,
    tenantId: string,
    authContext: AuthContext,
    idempotencyKey?: string,
  ): Promise<EmissionResult> {
    const options = dto.options;
    if (options?.type === 'SCHEDULE' || options?.type === 'RECURRING')
      return {
        kind: 'schedule',
        schedule: await this.schedules.createFromEmission(
          dto,
          tenantId,
          authContext,
          undefined,
          idempotencyKey,
        ),
      };
    this.assertNoRecurrence(options);
    const invoice = await this.invoices.emit(
      dto,
      tenantId,
      authContext,
      idempotencyKey,
    );
    // A note that is not queued anymore (a repeated request) is already counted or settled.
    const warnings =
      invoice.status === 'queued'
        ? await this.meiLimit.warningsFor(
            tenantId,
            executionEnvironment(authContext),
            invoice.companyId,
            invoice.amount,
          )
        : [];
    return {
      kind: 'invoice',
      invoice,
      ...(warnings.length > 0 && { warnings }),
    };
  }
}
