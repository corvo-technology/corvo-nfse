import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { ScheduleService } from '@/modules/invoice-schedule/application/schedule.service';
import type { InvoiceSchedule } from '@/modules/invoice-schedule/domain/invoice-schedule';
import { ScheduleNotFoundError } from '@/modules/invoice-schedule/domain/schedule-errors';
import {
  toScheduleResponse,
  type ScheduleResponseDto,
} from '@/modules/invoice-schedule/http/schedule.dto';
import {
  ScheduleIdInput,
  ScheduleListInput,
  ScheduleRunsInput,
  ScheduleUpdateInput,
} from '../dto/tool-input.dto';
import {
  CONFIRMATION_PROPERTIES,
  LIVE_CONFIRM_NOTE,
  previewResult,
} from './confirmation';
import {
  compact,
  scheduleContent,
  type PreviewCompanies,
} from './emission-preview';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';
import { canonicalJson } from './confirmation-store';

type Service = Pick<
  ScheduleService,
  | 'get'
  | 'list'
  | 'runs'
  | 'update'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'draftUpdate'
  | 'draftResume'
  | 'draftCancel'
>;

const SCHEDULE_ID = {
  schedule_id: { type: 'string', description: 'UUID of the schedule' },
} as const;
const PAGE = {
  limit: { type: 'number', description: '1 to 200, default 50' },
  offset: { type: 'number', description: 'Items to skip, default 0' },
} as const;
const RUN_RULE =
  'Schedules run at 09:00 America/Sao_Paulo on business days (Monday to Friday); a weekend date runs on Monday and the note takes the competence of the day it runs.';

export const SCHEDULE_LIST_TOOL = {
  name: 'schedule_list',
  description: `List scheduled (SCHEDULE) and recurring (RECURRING) invoices (NFS-e or NF-e, see type) in the connected environment. ${RUN_RULE}`,
  inputSchema: {
    type: 'object',
    properties: {
      status: {
        type: 'string',
        enum: ['active', 'paused', 'completed', 'cancelled'],
      },
      company_id: { type: 'string', description: 'UUID of a company' },
      ...PAGE,
    },
    required: [],
  },
} as const;

export const SCHEDULE_GET_TOOL = {
  name: 'schedule_get',
  description:
    'Get one schedule: status, next run date, attempts and the invoice body it issues.',
  inputSchema: {
    type: 'object',
    properties: SCHEDULE_ID,
    required: ['schedule_id'],
  },
} as const;

export const SCHEDULE_RUNS_TOOL = {
  name: 'schedule_runs',
  description:
    'Log of every attempt to run a schedule, newest first: the due date, the day it ran, the result, the invoice it issued or the error.',
  inputSchema: {
    type: 'object',
    properties: { ...SCHEDULE_ID, ...PAGE },
    required: ['schedule_id'],
  },
} as const;

export const SCHEDULE_UPDATE_TOOL = {
  name: 'schedule_update',
  description:
    'Change a schedule. Applies to the next runs only; notes already issued do not change. Send only what changes. Changing frequency or first_date recomputes the next run.' +
    LIVE_CONFIRM_NOTE +
    ' The preview shows each changed field before and after, and the next run.',
  inputSchema: {
    type: 'object',
    properties: {
      ...SCHEDULE_ID,
      nfe: {
        type: 'object',
        description:
          'Only for an NF-e schedule (type "nfe"): the NF-e fields to change, such as items, payments, recipient or additionalInfo. Each field sent replaces the stored one as a whole (send the full items list, not one item). The company cannot change. The other note fields below are for NFS-e schedules.',
      },
      amount: { type: 'number', description: 'New total in BRL' },
      description: { type: 'string' },
      discount: { type: 'number' },
      deduction: { type: 'number' },
      purchase_order: {
        type: 'string',
        maxLength: 60,
        description:
          'Purchase order printed on the next notes. Send an empty text to remove it.',
      },
      notes: {
        type: 'string',
        maxLength: 2000,
        description:
          'Free text printed on the next notes. Send an empty text to remove it.',
      },
      customer: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          tax_id: { type: 'string' },
          email: { type: 'string' },
        },
      },
      send_email: { type: 'boolean' },
      service_code: { type: 'string' },
      municipality_code: { type: 'string' },
      ends_on: {
        type: ['string', 'null'],
        description:
          'YYYY-MM-DD last day, or null to run until paused or cancelled',
      },
      frequency: { type: 'string', enum: ['WEEKLY', 'BIWEEKLY', 'MONTHLY'] },
      first_date: {
        type: 'string',
        description: 'YYYY-MM-DD the count of runs starts from',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['schedule_id'],
  },
} as const;

export const SCHEDULE_PAUSE_TOOL = {
  name: 'schedule_pause',
  description: 'Pause an active schedule. It stops running until resumed.',
  inputSchema: {
    type: 'object',
    properties: SCHEDULE_ID,
    required: ['schedule_id'],
  },
} as const;

export const SCHEDULE_RESUME_TOOL = {
  name: 'schedule_resume',
  description:
    'Resume a paused schedule (for example one paused after 3 failed attempts). It continues at its next occurrence; runs missed meanwhile are not issued.' +
    LIVE_CONFIRM_NOTE +
    ' The preview shows the customer, the amount, the frequency and the next run.',
  inputSchema: {
    type: 'object',
    properties: { ...SCHEDULE_ID, ...CONFIRMATION_PROPERTIES },
    required: ['schedule_id'],
  },
} as const;

export const SCHEDULE_CANCEL_TOOL = {
  name: 'schedule_cancel',
  description:
    'Cancel a schedule. This is final. Notes already issued stay.' +
    LIVE_CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: { ...SCHEDULE_ID, ...CONFIRMATION_PROPERTIES },
    required: ['schedule_id'],
  },
} as const;

async function parse<T extends object>(
  type: new () => T,
  raw: unknown,
): Promise<T> {
  const params = plainToInstance(type, raw as Record<string, unknown>);
  const errors = await validate(params);
  if (errors.length > 0) throw invalidInput(errors);
  return params;
}

/** A test connection only sees test schedules, a live one only live ones. */
async function owned(
  service: Service,
  id: string,
  ctx: AuthContext,
): Promise<InvoiceSchedule> {
  const schedule = await service.get(id, ctx.tenantId);
  if (schedule.props.environment !== executionEnvironment(ctx))
    throw new ScheduleNotFoundError();
  return schedule;
}

export function createScheduleListHandler(service: Service) {
  return async (raw: unknown, ctx: AuthContext) => {
    const p = await parse(ScheduleListInput, raw);
    const limit = p.limit ?? 50;
    const offset = p.offset ?? 0;
    const result = await service.list(
      ctx.tenantId,
      {
        status: p.status,
        companyId: p.company_id,
        environment: executionEnvironment(ctx),
      },
      { limit, offset },
    );
    return {
      schedules: result.items.map(toScheduleResponse),
      total: result.total,
      limit,
      offset,
    };
  };
}

export function createScheduleGetHandler(service: Service) {
  return async (
    raw: unknown,
    ctx: AuthContext,
  ): Promise<ScheduleResponseDto> => {
    const p = await parse(ScheduleIdInput, raw);
    return toScheduleResponse(await owned(service, p.schedule_id, ctx));
  };
}

export function createScheduleRunsHandler(service: Service) {
  return async (raw: unknown, ctx: AuthContext) => {
    const p = await parse(ScheduleRunsInput, raw);
    await owned(service, p.schedule_id, ctx);
    const limit = p.limit ?? 50;
    const offset = p.offset ?? 0;
    const result = await service.runs(p.schedule_id, ctx.tenantId, {
      limit,
      offset,
    });
    return {
      runs: result.items.map((run) => ({
        id: run.id,
        occurrence_on: run.occurrenceOn,
        ran_on: run.ranOn,
        attempt: run.attempt,
        outcome: run.outcome,
        invoice_id: run.invoiceId,
        error_code: run.errorCode,
        error_message: run.errorMessage,
        created_at: run.createdAt.toISOString(),
      })),
      total: result.total,
      limit,
      offset,
    };
  };
}

type Body = Record<string, unknown>;

/** Only what the caller sent, merged over the stored body so partial objects never drop fields. */
function invoicePatch(p: ScheduleUpdateInput, stored: Body): Body | undefined {
  const patch: Body = {};
  if (p.amount !== undefined) patch.amount = p.amount;
  if (p.discount !== undefined) patch.discount = p.discount;
  if (p.deduction !== undefined) patch.deduction = p.deduction;
  // An empty text clears the field: a blank value is dropped when the note is issued.
  if (p.purchase_order !== undefined) patch.purchaseOrder = p.purchase_order;
  if (p.notes !== undefined) patch.notes = p.notes;
  if (p.customer)
    patch.customer = {
      ...(stored.customer as Body | undefined),
      ...(p.customer.tax_id !== undefined ? { taxId: p.customer.tax_id } : {}),
      ...(p.customer.name !== undefined ? { name: p.customer.name } : {}),
      ...(p.customer.email !== undefined ? { email: p.customer.email } : {}),
    };
  if (
    p.description !== undefined ||
    p.service_code !== undefined ||
    p.municipality_code !== undefined
  )
    patch.service = {
      ...(stored.service as Body | undefined),
      ...(p.description !== undefined ? { description: p.description } : {}),
      ...(p.service_code !== undefined ? { code: p.service_code } : {}),
      ...(p.municipality_code !== undefined
        ? { municipalityCode: p.municipality_code }
        : {}),
    };
  if (p.send_email !== undefined)
    patch.options = {
      ...(stored.options as Body | undefined),
      email: { send: p.send_email },
    };
  return Object.keys(patch).length > 0 ? patch : undefined;
}

const isLivePreview = (raw: unknown, ctx: AuthContext) =>
  executionEnvironment(ctx) === 'live' &&
  (raw as { confirm?: unknown }).confirm !== true;

const isRecord = (value: unknown): value is Body =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The fields that differ, objects field by field and lists as a whole. */
function changesBetween(
  before: unknown,
  after: unknown,
  field = '',
): { field: string; before?: unknown; after?: unknown }[] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  if (field === '' || (isRecord(before) && isRecord(after))) {
    const [a, b] = [before as Body, after as Body];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      changesBetween(a[key], b[key], field ? `${field}.${key}` : key),
    );
  }
  return [compact({ field, before, after })];
}

/** What `update` can change, under the names the tool takes. */
const editable = ({ props }: InvoiceSchedule) => ({
  ...props.invoiceInput,
  ends_on: props.endsOn,
  frequency: props.frequency,
  first_date: props.anchorOn,
});

export function createScheduleUpdateHandler(
  service: Service,
  companies: PreviewCompanies,
) {
  return async (raw: unknown, ctx: AuthContext) => {
    const p = await parse(ScheduleUpdateInput, raw);
    const current = await owned(service, p.schedule_id, ctx);
    const isNfe = current.props.documentType === 'nfe';
    if (p.nfe && !isNfe)
      throw new McpToolError('Invalid input: nfe: only for an NF-e schedule', {
        nothingDone: true,
      });
    if (isNfe && invoicePatch(p, {}))
      throw new McpToolError(
        'Invalid input: this is an NF-e schedule: send the fields to change inside nfe (items, payments, recipient...)',
        { nothingDone: true },
      );
    const patch = {
      invoice: isNfe ? p.nfe : invoicePatch(p, current.props.invoiceInput),
      endsOn: p.ends_on,
      frequency: p.frequency,
      anchorOn: p.first_date,
    };
    if (isLivePreview(raw, ctx)) {
      const { before, after } = await service.draftUpdate(
        p.schedule_id,
        ctx.tenantId,
        patch,
      );
      return previewResult({
        action: 'schedule_update',
        schedule_id: p.schedule_id,
        changes: changesBetween(editable(before), editable(after)),
        // The whole note as it would be issued from now on.
        after: {
          status: after.props.status,
          ...(await scheduleContent(after, companies, ctx)),
        },
      });
    }
    return toScheduleResponse(
      await service.update(p.schedule_id, ctx.tenantId, patch),
    );
  };
}

function createActionHandler(
  service: Service,
  action: 'pause' | 'resume' | 'cancel',
  /** What a live connection shows before doing it; `pause` has none. */
  draft?: {
    of: (id: string, tenantId: string) => Promise<InvoiceSchedule>;
    companies: PreviewCompanies;
  },
) {
  return async (raw: unknown, ctx: AuthContext) => {
    const p = await parse(ScheduleIdInput, raw);
    await owned(service, p.schedule_id, ctx);
    if (draft && isLivePreview(raw, ctx))
      return previewResult({
        action: `schedule_${action}`,
        schedule_id: p.schedule_id,
        ...(await scheduleContent(
          await draft.of(p.schedule_id, ctx.tenantId),
          draft.companies,
          ctx,
        )),
      });
    return toScheduleResponse(
      await service[action](p.schedule_id, ctx.tenantId),
    );
  };
}
export const createSchedulePauseHandler = (service: Service) =>
  createActionHandler(service, 'pause');
export const createScheduleResumeHandler = (
  service: Service,
  companies: PreviewCompanies,
) =>
  createActionHandler(service, 'resume', {
    of: (id, tenantId) => service.draftResume(id, tenantId),
    companies,
  });
export const createScheduleCancelHandler = (
  service: Service,
  companies: PreviewCompanies,
) =>
  createActionHandler(service, 'cancel', {
    of: (id, tenantId) => service.draftCancel(id, tenantId),
    companies,
  });
