import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  NFE_CSOSN_VALUES,
  type NfeCsosn,
} from '@/modules/company/domain/nfe-settings';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { NfeSettingsView } from '@/modules/company/application/company-nfe-settings.service';
import type { EmissionRouterService } from '@/modules/invoice-schedule/application/emission-router.service';
import type { ScheduleDraft } from '@/modules/invoice-schedule/application/schedule.service';
import type { InvoiceSchedule } from '@/modules/invoice-schedule/domain/invoice-schedule';
import {
  INUTILIZATION_MAX_AHEAD,
  INUTILIZATION_MAX_RANGE,
} from '@/modules/nfe/application/nfe-sefaz-access';
import {
  assertNfeCancellable,
  nfeInvalidState,
} from '@/modules/nfe/application/nfe-errors';
import {
  CORRECTION_MAX,
  CORRECTION_MIN,
} from '@/modules/nfe/application/nfe-correct.service';
import { isAcceptedText } from '@/modules/nfe/domain/validators/text-charset.validator';
import { McpNfe, describeHttpError, type McpGoodsType } from './nfe-access';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  LIVE_CONFIRM_NOTE,
  previewResult,
} from './confirmation';
import { toDetailedNfe, toPublicNfe } from './public-shapes';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';
import { isOtherAddress } from './nfse-email-resend.tool';
import {
  compact,
  goodsSummary,
  previewCompany,
  todayInBrazil,
  type PreviewCompanies,
} from './emission-preview';

type Handler = (params: unknown, ctx: AuthContext) => Promise<unknown>;

export const INVOICE_TYPES = ['nfse', 'nfe', 'nfce'] as const;
export type McpInvoiceType = (typeof INVOICE_TYPES)[number];

/** The `type` property the shared tools got: absent means NFS-e, as before. */
export const TYPE_PROPERTY = {
  type: 'string',
  enum: [...INVOICE_TYPES],
  default: 'nfse',
  description:
    'Kind of invoice: "nfse" (default, services), "nfe" (goods, model 55) or "nfce" (sale to the consumer, model 65). Every workspace has them, in test (homologação) and in production; if the installation switched production off, live answers 422 NFE_PRODUCTION_DISABLED. With "nfe" or "nfce" use invoice_id, not access_key.',
} as const;

export const TYPE_ALL_PROPERTY = {
  ...TYPE_PROPERTY,
  enum: [...INVOICE_TYPES, 'all'],
  description:
    'Kind of invoice: "nfse" (default), "nfe" (goods), "nfce" (consumer sale) or "all" (NFS-e, NF-e and NFC-e together, newest first). With "nfe", "nfce" or "all" only status, company_id, external_id, limit and cursor filters apply.',
} as const;

const NFE_BODY_DESCRIPTION =
  'The NF-e as in POST /v1/invoices (camelCase, without companyId and type): recipient {taxId, name, indIeDest, stateRegistration?, email?, address{street, number, district, zip, cityCode, city, state}}, items[] {code, description, ncm, cfop, unit, quantity, unitPrice, tax? {csosn}}, payments[] {tPag, amount, card? {tpIntegra?, cnpj?, tBand?, cAut?}: left out, tPag 03, 04 and 17 go with tpIntegra 2}, natOp?, indPres? (1 in person, the default; 2 internet, 3 phone, 4 delivery, 5 in person outside the store, 9 other non-presential), intermediary? {cnpj, id} (sale on a marketplace: the platform CNPJ and the seller id there, 2 to 60 characters; indPres becomes 2 when left out; not with indPres 5), modFrete? (freight mode: 0 contracted by the sender/CIF, 1 by the recipient/FOB, 2 third parties, 3 own transport of the sender, 4 own transport of the recipient, 9 no transport; left out, 0 when the items charge freight, else 9), change?, additionalInfo?. The customer informs CFOP, NCM, CSOSN and origin; Corvo calculates the CSOSN 101 credit (pCredSN, vCredICMSSN) and the approximate taxes vTotTrib from the IBPT table (see nfse_calculate; a vTotTrib you send wins). Simples Nacional only: tax.csosn 102, 101, 400 or 500. For type "nfce" (consumer sale, model 65) put the NFC-e here instead: recipient? {taxId?, name?, email?, address? (needed for indPres 4)}, indPres? (1 in person, 4 delivery, 5 in person outside the store), items[], payments[] {tPag, amount, card? {tpIntegra?, cnpj?, tBand?, cAut?}}, change?, additionalInfo?; no natOp. The CPF/CNPJ of the consumer is optional but required above the limit of the state (R$ 10.000,00 by default). The NFC-e uses QR Code v3 (no CSC), has no correction letter and can be cancelled within 30 minutes.';

export const NFE_PROPERTY = {
  type: 'object',
  description: NFE_BODY_DESCRIPTION,
} as const;

/** `byType` for the check of whether a call needs a confirmation. */
export function byTypeCheck(
  nfse: (raw: unknown, ctx: AuthContext) => Promise<boolean>,
  other: Record<string, (raw: unknown, ctx: AuthContext) => Promise<boolean>>,
) {
  return async (raw: unknown, ctx: AuthContext): Promise<boolean> =>
    (other[typeOf(raw)] ?? nfse)(raw, ctx);
}

/** Reads `type`; anything else than the allowed values is an input error. */
export function typeOf(
  raw: unknown,
  allowed: readonly string[] = INVOICE_TYPES,
): string {
  const type = (raw as { type?: unknown } | null | undefined)?.type;
  if (type === undefined || type === null) return 'nfse';
  if (typeof type !== 'string' || !allowed.includes(type))
    throw new McpToolError(
      `Invalid input: type must be one of ${allowed.join(', ')}`,
    );
  return type;
}

/**
 * One handler that sends the call to the NF-e side when `type` says so and keeps the NFS-e handler
 * (and its behaviour) for everything else.
 */
export function byType(
  nfse: Handler,
  other: Record<string, Handler>,
  allowed: readonly string[] = INVOICE_TYPES,
): Handler {
  return async (raw, ctx) => {
    const type = typeOf(raw, allowed);
    const handler = other[type];
    return handler ? handler(raw, ctx) : nfse(raw, ctx);
  };
}

async function parse<T extends object>(
  cls: new () => T,
  raw: unknown,
): Promise<T> {
  const params = plainToInstance(cls, (raw ?? {}) as Record<string, unknown>);
  const errors = await validate(params);
  if (errors.length > 0) throw invalidInput(errors);
  return params;
}

const noResponse = { status: () => undefined, setHeader: () => undefined };

// --- inputs ------------------------------------------------------------------------------------

class CompanyInput {
  @IsUUID() company_id!: string;
}

class NfeSettingsGetInput extends CompanyInput {
  @IsOptional() @IsBoolean() check_sefaz?: boolean;
}

class NfeIssueInput extends CompanyInput {
  @IsObject() nfe!: Record<string, unknown>;
  @IsOptional() @IsIn(['IMMEDIATE', 'SCHEDULE', 'RECURRING']) emission_type?:
    'IMMEDIATE' | 'SCHEDULE' | 'RECURRING';
  @IsOptional() @IsDateString() competence_date?: string;
  @IsOptional() @IsIn(['WEEKLY', 'BIWEEKLY', 'MONTHLY']) recurrence_frequency?:
    'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
  @IsOptional() @IsDateString() recurrence_ends_on?: string;
  /** Required to execute; a live preview does without it (the confirmation gives one). */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  idempotency_key?: string;
  @IsOptional() @IsString() @MaxLength(255) external_id?: string;
  @IsOptional() @IsBoolean() send_email?: boolean;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

class NfeValidateInput extends CompanyInput {
  @IsObject() nfe!: Record<string, unknown>;
  @IsOptional() @IsIn(['nfe', 'nfce']) type?: McpGoodsType;
}

class NfeIdInput {
  @IsUUID() invoice_id!: string;
}

class NfeListInput {
  @IsOptional() @IsUUID() company_id?: string;
  @IsOptional() @IsString() @MaxLength(255) external_id?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(1000) limit?: number;
  @IsOptional() @IsString() cursor?: string;
}

class NfeEmailResendInput extends NfeIdInput {
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

class NfeRepeatInput extends NfeIdInput {
  @IsOptional() @IsIn(['nfe', 'nfce']) type?: McpGoodsType;
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  idempotency_key?: string;
  @IsOptional() @IsString() @MaxLength(5000) additional_info?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

class NfeCancelInput extends NfeIdInput {
  @IsString() @MinLength(15) @MaxLength(255) description!: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

class NfeCorrectInput extends NfeIdInput {
  @IsString() @MinLength(15) @MaxLength(1000) correction!: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

class NfeDownloadInput extends NfeIdInput {
  @IsOptional() @IsIn(['pdf', 'xml']) format?: 'pdf' | 'xml';
  @IsOptional() @IsBoolean() inline?: boolean;
}

class NfeReviewInput extends NfeIdInput {
  @IsIn(['retry', 'discard']) action!: 'retry' | 'discard';
}

class NfeInutilizeInput extends CompanyInput {
  @IsOptional() @IsIn([55, 65]) model?: 55 | 65;
  @IsInt() @Min(0) @Max(999) series!: number;
  @IsInt() @Min(1) @Max(999999999) start!: number;
  @IsInt() @Min(1) @Max(999999999) end!: number;
  @IsString() @MinLength(15) @MaxLength(255) justification!: string;
  @IsOptional() @IsString() @MaxLength(255) idempotency_key?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

class NfeGapsInput {
  @IsOptional() @IsUUID() company_id?: string;
  @IsOptional() @IsIn([55, 65]) model?: 55 | 65;
}

const typeOfModel = (model?: 55 | 65): McpGoodsType =>
  model === 65 ? 'nfce' : 'nfe';

class NfeSettingsUpdateInput extends CompanyInput {
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(18)
  state_registration?: string;
  @IsOptional() @IsIn([1, 4]) crt?: 1 | 4;
  @IsOptional() @IsInt() @Min(0) @Max(999) default_series?: number;
  @IsOptional() @IsInt() @Min(0) @Max(999) nfce_default_series?: number;
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  default_nat_op?: string;
  @IsOptional()
  @IsIn(NFE_CSOSN_VALUES)
  default_csosn?: NfeCsosn;
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  p_cred_sn?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(8) default_origin?: number;
}

// --- NF-e side of the shared tools (type "nfe") ------------------------------------------------

type Accepted = { id: string; status: string; replayed?: true };

function requiredKey(key: string | undefined): string {
  if (!key)
    throw new McpToolError(
      'Invalid input: idempotency_key: required (repeat the same key to avoid issuing twice)',
    );
  return key;
}

const isLivePreview = (ctx: AuthContext, confirm: boolean | undefined) =>
  executionEnvironment(ctx) === 'live' && confirm !== true;

type NfeScheduler = Pick<
  EmissionRouterService,
  'scheduleNfe' | 'previewScheduleNfe'
>;

/** What the note takes from the company settings, so that a change there asks for a new confirmation. */
async function goodsDefaults(
  nfe: McpNfe,
  ctx: AuthContext,
  companyId: string,
  kind: McpGoodsType,
  body: Record<string, unknown>,
) {
  try {
    const view = await nfe.withSettings(ctx, 'nfe.documents.view', (settings) =>
      settings.get(companyId, ctx.activeTenantId, executionEnvironment(ctx)),
    );
    return compact({
      series: kind === 'nfce' ? view.nfceDefaultSeries : view.defaultSeries,
      nature_of_operation:
        kind === 'nfe' && !body.natOp ? view.defaultNatOp : undefined,
      crt: view.crt,
      csosn: view.defaultCsosn,
      origin: view.defaultOrigin,
      pis_cst: view.defaultPisCst,
      cofins_cst: view.defaultCofinsCst,
      credit_rate: view.pCredSN,
    });
  } catch {
    // Without access to the settings the preview goes without them.
    return undefined;
  }
}

async function scheduleNfe(
  nfe: McpNfe,
  scheduler: NfeScheduler,
  companies: PreviewCompanies,
  params: NfeIssueInput,
  ctx: AuthContext,
): Promise<unknown> {
  if (!params.competence_date)
    throw new McpToolError(
      'Invalid input: competence_date: required with SCHEDULE or RECURRING (the date of the first run, from tomorrow on)',
    );
  if (params.emission_type === 'RECURRING' && !params.recurrence_frequency)
    throw new McpToolError(
      'Invalid input: recurrence_frequency: required when emission_type is RECURRING',
    );
  if (
    params.emission_type !== 'RECURRING' &&
    (params.recurrence_frequency || params.recurrence_ends_on)
  )
    throw new McpToolError(
      'Invalid input: recurrence_frequency and recurrence_ends_on are only allowed when emission_type is RECURRING',
    );
  const body = {
    ...params.nfe,
    companyId: params.company_id,
    competenceDate: params.competence_date,
    options: {
      type: params.emission_type,
      ...(params.recurrence_frequency
        ? {
            recurrence: {
              frequency: params.recurrence_frequency,
              endsOn: params.recurrence_ends_on,
            },
          }
        : {}),
    },
    ...(params.external_id ? { externalId: params.external_id } : {}),
    ...(params.send_email !== undefined
      ? { sendEmail: params.send_email }
      : {}),
  };
  if (isLivePreview(ctx, params.confirm)) {
    const draft = await nfe.run<ScheduleDraft>(ctx, 'nfe.documents.issue', () =>
      scheduler.previewScheduleNfe(
        body,
        ctx.tenantId,
        ctx,
        params.idempotency_key,
      ),
    );
    return previewResult({
      action: 'schedule',
      type: 'nfe',
      environment: 'live',
      company: await previewCompany(companies, params.company_id, ctx),
      ...goodsSummary(body),
      company_defaults: await goodsDefaults(
        nfe,
        ctx,
        params.company_id,
        'nfe',
        params.nfe,
      ),
      kind: draft.schedule.props.kind,
      frequency: draft.schedule.props.frequency,
      first_run_on: draft.schedule.props.nextRunOn,
      ends_on: draft.schedule.props.endsOn,
      ...(draft.replay ? { already_done: true } : {}),
    });
  }
  const key = requiredKey(params.idempotency_key);
  const schedule = await nfe.run<InvoiceSchedule>(
    ctx,
    'nfe.documents.issue',
    () => scheduler.scheduleNfe(body, ctx.tenantId, ctx, key),
  );
  const p = schedule.props;
  return {
    type: 'nfe',
    schedule_id: p.id,
    kind: p.kind,
    frequency: p.frequency,
    status: p.status,
    next_run_on: p.nextRunOn,
    ends_on: p.endsOn,
  };
}

export function createNfeIssueHandler(
  nfe: McpNfe,
  kind: McpGoodsType,
  scheduler: NfeScheduler,
  companies: PreviewCompanies,
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeIssueInput, raw);
    if (
      params.emission_type === 'SCHEDULE' ||
      params.emission_type === 'RECURRING'
    ) {
      if (kind === 'nfce')
        throw new McpToolError(
          'INVOICE_OPERATION_NOT_SUPPORTED: A NFC-e é venda presencial e não pode ser agendada nem recorrente: emita no momento da venda',
        );
      return scheduleNfe(nfe, scheduler, companies, params, ctx);
    }
    if (params.recurrence_frequency || params.recurrence_ends_on)
      throw new McpToolError(
        'Invalid input: recurrence_frequency and recurrence_ends_on are only allowed when emission_type is RECURRING',
      );
    const body = {
      ...params.nfe,
      companyId: params.company_id,
      ...(params.external_id ? { externalId: params.external_id } : {}),
      ...(params.send_email !== undefined
        ? { sendEmail: params.send_email }
        : {}),
    };
    if (isLivePreview(ctx, params.confirm)) {
      const checked = await nfe.run<{ warnings?: unknown[] }>(
        ctx,
        'nfe.documents.issue',
        (routes, call) => routes.validate(body, false, call),
        kind,
      );
      return previewResult({
        action: 'issue',
        type: kind,
        environment: 'live',
        company: await previewCompany(companies, params.company_id, ctx),
        ...goodsSummary(body),
        company_defaults: await goodsDefaults(
          nfe,
          ctx,
          params.company_id,
          kind,
          body,
        ),
        issue_date: todayInBrazil(),
        ...(checked.warnings ? { warnings: checked.warnings } : {}),
      });
    }
    const key = requiredKey(params.idempotency_key);
    const result = await nfe.run<Accepted>(
      ctx,
      'nfe.documents.issue',
      (routes, call) => routes.create(body, key, call, noResponse),
      kind,
    );
    return {
      type: kind,
      invoice_id: result.id,
      status: result.status,
      ...(result.replayed ? { replayed: true } : {}),
    };
  };
}

export function createNfeGetHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeIdInput, raw);
    const invoice = await nfe.run(
      ctx,
      'nfe.documents.view',
      (r, c) => r.get(params.invoice_id, c),
      kind,
    );
    const events = await nfe.run(
      ctx,
      'nfe.documents.view',
      (r, c) => r.events(params.invoice_id, c),
      kind,
    );
    return { invoice: toDetailedNfe(invoice), events };
  };
}

type Page = {
  data: unknown[];
  pagination: { nextCursor: string | null };
};

export function createNfeListHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeListInput, raw);
    const page = await nfe.run<Page>(
      ctx,
      'nfe.documents.view',
      (r, c) =>
        r.list(
          {
            limit: params.limit ?? 50,
            cursor: params.cursor,
            companyId: params.company_id,
            status: params.status,
            externalId: params.external_id,
          },
          c,
        ),
      kind,
    );
    return {
      invoices: page.data.map(toPublicNfe),
      next_cursor: page.pagination.nextCursor,
    };
  };
}

const parseEmailResend = (raw: unknown) => {
  const input = { ...((raw ?? {}) as Record<string, unknown>) };
  if (typeof input.email === 'string') input.email = input.email.trim();
  return parse(NfeEmailResendInput, input);
};

async function noteEmail(
  nfe: McpNfe,
  ctx: AuthContext,
  id: string,
  kind: McpGoodsType,
) {
  const note = await nfe.run<{ recipient?: { email?: string | null } | null }>(
    ctx,
    'nfe.documents.view',
    (r, c) => r.get(id, c),
    kind,
  );
  return { note, onNote: note.recipient?.email };
}

/** A live resend of an NF-e or NFC-e needs a confirmation only when it goes somewhere new. */
export function nfeEmailResendNeedsConfirmation(
  nfe: McpNfe,
  kind: McpGoodsType,
) {
  return async (raw: unknown, ctx: AuthContext): Promise<boolean> => {
    const { invoice_id, email } = await parseEmailResend(raw);
    if (!email) return false;
    const { onNote } = await noteEmail(nfe, ctx, invoice_id, kind);
    return isOtherAddress(email, onNote);
  };
}

/** `nfse_email_resend` for an NF-e or a NFC-e: the XML and the DANFE (DANFCE) again, by e-mail. */
export function createNfeEmailResendHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parseEmailResend(raw);
    // Only reached without confirm in live when the address is a new one.
    if (
      isLivePreview(ctx, (raw as { confirm?: boolean }).confirm) &&
      params.email
    ) {
      const { note, onNote } = await noteEmail(
        nfe,
        ctx,
        params.invoice_id,
        kind,
      );
      if (isOtherAddress(params.email, onNote)) {
        const view = toPublicNfe(note);
        return previewResult(
          compact({
            action: 'email_resend',
            type: kind,
            invoice_id: view.id,
            status: view.status,
            series: view.series,
            number: view.number,
            customer_name: view.recipientName,
            amount: view.amount,
            email_on_note: onNote,
            send_to: params.email,
          }),
        );
      }
    }
    const result = await nfe.run<{ emailId: string; status: string }>(
      ctx,
      'nfe.documents.issue',
      (r, c) => r.email(params.invoice_id, params.email, undefined, c),
      kind,
    );
    return {
      type: kind,
      invoice_id: params.invoice_id,
      email_id: result.emailId,
      status: result.status,
    };
  };
}

/** `type: "all"`: NFS-e, NF-e and NFC-e in one list; falls back to the NFS-e list when neither is for this member. */
export function createAllListHandler(nfe: McpNfe, nfse: Handler): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeListInput, raw);
    const page = await nfe.summaries(ctx, {
      companyId: params.company_id,
      status: params.status,
      externalId: params.external_id,
      limit: params.limit ?? 50,
      cursor: params.cursor,
    });
    if (!page) return nfse({ ...(raw as object), type: undefined }, ctx);
    return {
      invoices: page.data.map((item) => ({
        type: item.type,
        id: item.id,
        companyId: item.companyId,
        status: item.status,
        number: item.number,
        accessKey: item.accessKey,
        amount: item.amount,
        externalId: item.externalId,
        issuedAt: item.issuedAt,
        createdAt: item.createdAt,
      })),
      next_cursor: page.pagination.nextCursor,
    };
  };
}

export function createNfeCancelHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeCancelInput, raw);
    if (params.confirm !== true) {
      const target = toPublicNfe(
        await nfe.run(
          ctx,
          'nfe.documents.view',
          (r, c) => r.get(params.invoice_id, c),
          kind,
        ),
      );
      // The preview refuses what the confirmation would refuse (a rejected or already cancelled note).
      try {
        assertNfeCancellable(target.status);
      } catch (error) {
        throw describeHttpError(error);
      }
      return previewResult({
        action: 'cancel',
        type: kind,
        invoice_id: target.id,
        status: target.status,
        series: target.series,
        number: target.number,
        customer_name: target.recipientName,
        amount: target.amount,
        description: params.description,
      });
    }
    const doc = await nfe.run<{ id: string; status: string }>(
      ctx,
      'nfe.documents.manage',
      (r, c) =>
        r.cancel(params.invoice_id, { justification: params.description }, c),
      kind,
    );
    return { type: kind, invoice_id: doc.id, status: doc.status };
  };
}

type Download = {
  downloadUrl: string;
  expiresAt: string;
  fileName: string;
  mimeType: string;
};

async function nfeDownload(
  nfe: McpNfe,
  ctx: AuthContext,
  id: string,
  format: 'pdf' | 'xml',
  kind: McpGoodsType,
) {
  const file = await nfe.run<Download>(
    ctx,
    'nfe.documents.view',
    (r, c) => r.downloadUrl(id, format, c, noResponse as never),
    kind,
  );
  return {
    type: kind,
    invoice_id: id,
    format,
    download_url: file.downloadUrl,
    expires_at: file.expiresAt,
    file_name: file.fileName,
    mime_type: file.mimeType,
  };
}

export function createNfeDownloadPdfHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeDownloadInput, raw);
    if (params.inline === true)
      throw new McpToolError(
        `inline is not available for ${kind === 'nfce' ? 'NFC-e' : 'NF-e'}: use the download link (nfse_get_download_url with type "${kind}")`,
      );
    return nfeDownload(nfe, ctx, params.invoice_id, 'pdf', kind);
  };
}

export function createNfeGetDownloadUrlHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeDownloadInput, raw);
    return nfeDownload(
      nfe,
      ctx,
      params.invoice_id,
      params.format ?? 'pdf',
      kind,
    );
  };
}

/** `nfse_review` for an NF-e or a NFC-e: "retry" asks the SEFAZ by the access key, "discard" drops a rejected one. */
export function createNfeReviewHandler(
  nfe: McpNfe,
  kind: McpGoodsType = 'nfe',
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeReviewInput, raw);
    if (isLivePreview(ctx, (raw as { confirm?: boolean }).confirm)) {
      const note = toPublicNfe(
        await nfe.run(
          ctx,
          'nfe.documents.manage',
          (r, c) => r.get(params.invoice_id, c),
          kind,
        ),
      );
      return previewResult(
        compact({
          action: 'review',
          review_action: params.action,
          type: kind,
          invoice_id: note.id,
          status: note.status,
          series: note.series,
          number: note.number,
          customer_name: note.recipientName,
          amount: note.amount,
          error_code: note.errorCode,
          error_message: note.errorMessage,
          effect:
            params.action === 'retry'
              ? 'The SEFAZ is asked for the note by its access key, and the note takes the answer.'
              : 'The rejected note is dropped, to be fixed and sent again.',
        }),
      );
    }
    const doc = await nfe.run<{ id: string; status: string }>(
      ctx,
      'nfe.documents.manage',
      (r, c) =>
        params.action === 'retry'
          ? r.sync(params.invoice_id, c)
          : r.discard(params.invoice_id, c),
      kind,
    );
    return {
      type: kind,
      invoice_id: doc.id,
      action: params.action,
      outcome: 'accepted',
      status: doc.status,
    };
  };
}

// --- tools that only exist for NF-e ------------------------------------------------------------

export const NFE_VALIDATE_TOOL = {
  name: 'nfe_validate',
  description:
    'Dry-run of an NF-e or a NFC-e: checks the data and returns the problems field by field (issues), without numbering, sending or charging anything. Always run it before nfse_issue with type "nfe" or "nfce". `valid` only says the data is fine: `warnings` (when present) comes from the last SEFAZ check kept for the company and says it may not be able to issue (for example the SEFAZ answered 257, no state registration or not enabled), or that it was never checked (run nfe_settings_get with check_sefaz=true). Warnings do not block. Live emission also needs NFE_PRODUCTION_ENABLED (else NFE_PRODUCTION_DISABLED).',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: {
        type: 'string',
        description: 'UUID of the issuing company (company_list).',
      },
      type: {
        type: 'string',
        enum: ['nfe', 'nfce'],
        default: 'nfe',
        description:
          'Which note to check: "nfe" (default) or "nfce" (consumer sale).',
      },
      nfe: NFE_PROPERTY,
    },
    required: ['company_id', 'nfe'],
  },
} as const;

export const NFE_REPEAT_TOOL = {
  name: 'nfe_repeat',
  description:
    'Issue a new NF-e or NFC-e copying a previous one: same company, recipient, items, payments, nature of operation and additional information. ' +
    'Use it for "emit the same note as last time": find the previous note with nfse_list (type "nfe" or "nfce"), then pass its invoice_id and the same type. ' +
    'It never copies the number, access key, protocol or date: the new note is numbered and dated when it is issued, and goes through the same checks as nfse_issue (run nfe_validate first when the data may have changed, such as prices). ' +
    'Optional additional_info replaces the copied text. It uses a credit like nfse_issue and returns immediately with the queued status; follow it with nfse_get. It works in test and in production (422 NFE_PRODUCTION_DISABLED if the installation switched production off). Confirm the recipient and the amount with the user before calling.' +
    LIVE_CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'UUID of the NF-e or NFC-e to copy',
      },
      type: {
        type: 'string',
        enum: ['nfe', 'nfce'],
        default: 'nfe',
        description: 'Kind of the note to copy: "nfe" (default) or "nfce".',
      },
      idempotency_key: {
        type: 'string',
        description:
          'Repeat the same key to avoid issuing twice. Required in a test connection; in a live one, when left out, it is derived from the confirmation_token.',
      },
      ...CONFIRMATION_PROPERTIES,
      additional_info: {
        type: 'string',
        maxLength: 5000,
        description: 'New additional information. Defaults to the copied one.',
      },
    },
    required: ['invoice_id'],
  },
} as const;

export const NFE_CORRECT_TOOL = {
  name: 'nfe_correct',
  description:
    'Send a correction letter (CC-e) for an authorized NF-e. It cannot change values, taxes, the parties or the dates. 15 to 1000 characters. The letter is sent to the SEFAZ and starts as pending: check its final status with nfse_get and type "nfe" (invoice.fiscalEvents: sequence, text, status, protocol, date). A NFC-e has no correction letter: this tool answers INVOICE_OPERATION_NOT_SUPPORTED for it (cancel within 30 minutes and issue another).' +
    LIVE_CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: { type: 'string', description: 'UUID of the NF-e' },
      correction: {
        type: 'string',
        minLength: 15,
        maxLength: 1000,
        description: 'The correction text.',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['invoice_id', 'correction'],
  },
} as const;

export const NFE_INUTILIZE_TOOL = {
  name: 'nfe_inutilize',
  description:
    'Inutilize a range of NF-e (model 55, default) or NFC-e (model 65) numbers that will never be used (for example the gaps from nfe_number_gaps). It cannot be undone. At most 1000 numbers per request, and the range may not start more than 1000 numbers after the last number used. Justification of 15 to 255 characters.' +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      company_id: {
        type: 'string',
        description: 'UUID of the issuing company',
      },
      model: {
        type: 'number',
        enum: [55, 65],
        default: 55,
        description: '55 for NF-e (default), 65 for NFC-e.',
      },
      series: { type: 'number', minimum: 0, maximum: 999 },
      start: { type: 'number', minimum: 1 },
      end: { type: 'number', minimum: 1 },
      justification: { type: 'string', minLength: 15, maxLength: 255 },
      idempotency_key: {
        type: 'string',
        description: 'Repeat the same key to avoid doing it twice.',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['company_id', 'series', 'start', 'end', 'justification'],
  },
} as const;

export const NFE_NUMBER_GAPS_TOOL = {
  name: 'nfe_number_gaps',
  description:
    'List the skipped NF-e (model 55, default) or NFC-e (model 65) numbers (gaps) per company and series. Use nfe_inutilize to close a gap the person confirms will never be used.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: {
        type: 'string',
        description: 'Only this company (UUID). Omit for all.',
      },
      model: {
        type: 'number',
        enum: [55, 65],
        default: 55,
        description: '55 for NF-e (default), 65 for NFC-e.',
      },
    },
  },
} as const;

export const NFE_SETTINGS_GET_TOOL = {
  name: 'nfe_settings_get',
  description:
    'NF-e and NFC-e settings of a company (state registration, CRT, default series, NFC-e series, nature of operation and tax defaults) and what is still missing (missing) before it can issue an NF-e. `readiness` says whether the company can issue NF-e and NFC-e: by default it is the last answer kept (null if never checked); with check_sefaz=true it asks the SEFAZ now (Consulta Cadastro, with the company certificate) which state registrations (IE) the CNPJ has and whether they are enabled, and answers `status`, a plain pt-BR `message` and `suggestedStateRegistration` (the IE to save with nfe_settings_update). Run it with check_sefaz=true BEFORE the first NF-e or NFC-e of a company, and again after a 245 rejection ("CNPJ Emitente não cadastrado"): a company with no IE (service-only) cannot issue NF-e or NFC-e. `unavailable` means the state has no consulta or the SEFAZ did not answer: nothing is known.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: { type: 'string', description: 'UUID of the company' },
      check_sefaz: {
        type: 'boolean',
        description:
          'Ask the SEFAZ now and fill `readiness` with the live answer. Default false: no SEFAZ call.',
      },
    },
    required: ['company_id'],
  },
} as const;

export const NFE_SETTINGS_UPDATE_TOOL = {
  name: 'nfe_settings_update',
  description:
    'Set the NF-e and NFC-e settings of a company: state registration (IE, validated for the state of the company; leave it out to use the IE the SEFAZ has for the CNPJ when there is exactly one enabled) plus optional defaults (default_series for the NF-e, nfce_default_series for the NFC-e, default_csosn 102, 101, 400 or 500; CSOSN 101 needs p_cred_sn, the credit rate). The CRT follows the tax regime of the company (Simples Nacional 1, MEI 4); send `crt` only to override it. Returns the settings, what is still missing and `registrationWarning` when the SEFAZ cadastro says the IE will be refused.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: { type: 'string', description: 'UUID of the company' },
      state_registration: {
        type: 'string',
        description:
          'IE, digits. Optional: left out, the IE found at the SEFAZ is used (when there is exactly one enabled)',
      },
      crt: { type: 'number', enum: [1, 4] },
      default_series: { type: 'number', minimum: 0, maximum: 999 },
      nfce_default_series: { type: 'number', minimum: 0, maximum: 999 },
      default_nat_op: { type: 'string', maxLength: 60 },
      default_csosn: {
        type: 'string',
        enum: [...NFE_CSOSN_VALUES],
        description:
          'Default CSOSN of the items: 102 and 400 without credit, 101 with credit (needs p_cred_sn), 500 ICMS charged before by substitution',
      },
      p_cred_sn: {
        type: ['number', 'null'],
        minimum: 0,
        maximum: 100,
        description:
          'Rate of the credit allowed by the Simples Nacional (pCredSN), in percent, up to 4 decimals. Required to issue with CSOSN 101. Left out, the saved value stays; null clears it',
      },
      default_origin: { type: 'number', minimum: 0, maximum: 8 },
    },
    required: ['company_id'],
  },
} as const;

/** The tools that exist only for NF-e and NFC-e (`nfe_correct` only with NF-e). */
export const NFE_ONLY_TOOL_NAMES = [
  NFE_VALIDATE_TOOL.name,
  NFE_REPEAT_TOOL.name,
  NFE_CORRECT_TOOL.name,
  NFE_INUTILIZE_TOOL.name,
  NFE_NUMBER_GAPS_TOOL.name,
  NFE_SETTINGS_GET_TOOL.name,
  NFE_SETTINGS_UPDATE_TOOL.name,
] as const;

/** `nfse_calculate` with type "nfe" or "nfce": the tax preview of goods (nothing is saved or charged). */
export function createProductCalculateHandler(
  nfe: McpNfe,
  kind: McpGoodsType,
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeValidateInput, raw);
    return nfe.run<Record<string, unknown>>(
      ctx,
      'nfe.documents.issue',
      (r, c) =>
        r.calculate(
          { ...params.nfe, companyId: params.company_id, type: kind },
          c,
        ),
      kind,
    );
  };
}

export function createNfeValidateHandler(nfe: McpNfe): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeValidateInput, raw);
    // The XML never goes to the agent: issues and the numbers only.
    const result = await nfe.run<Record<string, unknown>>(
      ctx,
      'nfe.documents.issue',
      (r, c) =>
        r.validate({ ...params.nfe, companyId: params.company_id }, false, c),
      params.type ?? 'nfe',
    );
    const { xml: _xml, ...safe } = result;
    const warnings = await registrationWarnings(
      nfe,
      ctx,
      params.company_id,
      params.type ?? 'nfe',
    );
    return warnings.length > 0 ? { ...safe, warnings } : safe;
  };
}

/**
 * Non-blocking notes from the LAST SEFAZ check kept with the settings (no SEFAZ call here): the
 * company may not be able to issue even when the data is valid. Never fails the validation.
 */
async function registrationWarnings(
  nfe: McpNfe,
  ctx: AuthContext,
  companyId: string,
  type: McpGoodsType,
): Promise<string[]> {
  try {
    const view = await nfe.withSettings(ctx, 'nfe.documents.view', (settings) =>
      settings.get(companyId, ctx.activeTenantId, executionEnvironment(ctx)),
    );
    const readiness = view.readiness;
    if (!readiness)
      return [
        'The SEFAZ was never asked about this company: run nfe_settings_get with check_sefaz=true before the first note to know whether it can issue.',
      ];
    if (readiness.status === 'ready' || readiness.status === 'ie_suggested')
      return [];
    // The NFC-e has its own credenciamento that the consulta does not show.
    if (type === 'nfce' && readiness.status === 'not_credentialed') return [];
    return [
      `The last SEFAZ check says this company may not be able to issue (${readiness.status}): ${readiness.message} Run nfe_settings_get with check_sefaz=true to check again.`,
    ];
  } catch {
    return [];
  }
}

export function createNfeRepeatHandler(
  nfe: McpNfe,
  companies: PreviewCompanies,
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeRepeatInput, raw);
    const kind = params.type ?? 'nfe';
    const changes =
      params.additional_info === undefined
        ? {}
        : { additionalInfo: params.additional_info };
    if (isLivePreview(ctx, params.confirm)) {
      const draft = await nfe.run<Record<string, unknown>>(
        ctx,
        'nfe.documents.issue',
        (r, c) => r.repeatDraft(params.invoice_id, changes, c),
        kind,
      );
      const checked = await nfe.run<{ warnings?: unknown[] }>(
        ctx,
        'nfe.documents.issue',
        (r, c) => r.validate(draft, false, c),
        kind,
      );
      return previewResult({
        action: 'issue',
        type: kind,
        environment: 'live',
        company: await previewCompany(companies, String(draft.companyId), ctx),
        ...goodsSummary(draft),
        company_defaults: await goodsDefaults(
          nfe,
          ctx,
          String(draft.companyId),
          kind,
          draft,
        ),
        issue_date: todayInBrazil(),
        copied_from_invoice_id: params.invoice_id,
        ...(checked.warnings ? { warnings: checked.warnings } : {}),
      });
    }
    const key = requiredKey(params.idempotency_key);
    const result = await nfe.run<Accepted>(
      ctx,
      'nfe.documents.issue',
      (r, c) => r.repeat(params.invoice_id, changes, key, c, noResponse),
      kind,
    );
    return {
      type: kind,
      invoice_id: result.id,
      status: result.status,
      copied_from_invoice_id: params.invoice_id,
      ...(result.replayed ? { replayed: true } : {}),
    };
  };
}

export function createNfeCorrectHandler(
  nfe: McpNfe,
  companies: PreviewCompanies,
): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeCorrectInput, raw);
    if (isLivePreview(ctx, params.confirm))
      return previewCorrection(nfe, companies, params, ctx);
    // By the id: a NFC-e answers with the API's own INVOICE_OPERATION_NOT_SUPPORTED.
    const event = await nfe.runOwned<Record<string, unknown>>(
      ctx,
      'nfe.documents.manage',
      params.invoice_id,
      (r, c) =>
        r.correct(params.invoice_id, { correction: params.correction }, c),
    );
    return {
      ...event,
      next_step:
        'The SEFAZ answers a little later (status pending until then). To see the final status, protocol and date of this letter call nfse_get with type "nfe" and this invoice_id: it lists the letters in invoice.fiscalEvents.',
    };
  };
}

/** The note a correction letter would go to, refusing what the sending itself would refuse. */
async function previewCorrection(
  nfe: McpNfe,
  companies: PreviewCompanies,
  params: NfeCorrectInput,
  ctx: AuthContext,
) {
  let type: McpGoodsType = 'nfe';
  const note = toPublicNfe(
    await nfe.runOwned(
      ctx,
      'nfe.documents.manage',
      params.invoice_id,
      (r, c) => {
        type = r.type;
        return r.get(params.invoice_id, c);
      },
    ),
  );
  if ((type as McpGoodsType) === 'nfce')
    throw new McpToolError(
      'INVOICE_OPERATION_NOT_SUPPORTED: A NFC-e não tem carta de correção: cancele em até 30 minutos e emita outra.',
    );
  const correction = params.correction.trim();
  if (correction.length < CORRECTION_MIN || !isAcceptedText(correction))
    throw new McpToolError(
      `Invalid input: correction: ${CORRECTION_MIN} to ${CORRECTION_MAX} characters, only letters, digits and common punctuation (no emoji or line breaks)`,
    );
  if (note.status !== 'authorized')
    throw describeHttpError(nfeInvalidState(note.status, 'corrected'));
  return previewResult({
    action: 'correct',
    type: 'nfe',
    environment: 'live',
    company: await previewCompany(companies, note.companyId, ctx),
    invoice_id: note.id,
    series: note.series,
    number: note.number,
    customer_name: note.recipientName,
    amount: note.amount,
    correction,
  });
}

export function createNfeInutilizeHandler(nfe: McpNfe): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeInutilizeInput, raw);
    if (params.end < params.start)
      throw new McpToolError('Invalid input: end: must not be before start');
    if (params.confirm !== true)
      return previewResult({
        action: 'inutilize',
        type: typeOfModel(params.model),
        model: params.model ?? 55,
        company_id: params.company_id,
        series: params.series,
        start: params.start,
        end: params.end,
        numbers: params.end - params.start + 1,
        max_numbers_per_request: INUTILIZATION_MAX_RANGE,
        ...(params.end - params.start + 1 > INUTILIZATION_MAX_RANGE
          ? {
              warning: `This range has more than ${INUTILIZATION_MAX_RANGE} numbers and will be refused (INUTILIZATION_RANGE_TOO_LARGE): split it. A range that starts more than ${INUTILIZATION_MAX_AHEAD} numbers after the last number used is also refused (INUTILIZATION_RANGE_TOO_FAR).`,
            }
          : {}),
        justification: params.justification,
      });
    return nfe.run(
      ctx,
      'nfe.documents.manage',
      (r, c) =>
        r.createInutilization(
          {
            companyId: params.company_id,
            series: params.series,
            start: params.start,
            end: params.end,
            justification: params.justification,
          },
          params.idempotency_key,
          c,
          noResponse,
        ),
      typeOfModel(params.model),
    );
  };
}

export function createNfeNumberGapsHandler(nfe: McpNfe): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeGapsInput, raw);
    const gaps = await nfe.run<unknown[]>(
      ctx,
      'nfe.documents.view',
      (r, c) => r.numberGaps({ companyId: params.company_id }, c),
      typeOfModel(params.model),
    );
    return { gaps };
  };
}

/** `nfceAutoOffline` is deprecated (the offline contingency is always on): the agents never see it. */
function withoutDeprecated(
  view: NfeSettingsView,
): Omit<NfeSettingsView, 'nfceAutoOffline'> {
  const { nfceAutoOffline: _deprecated, ...rest } = view;
  return rest;
}

export function createNfeSettingsGetHandler(nfe: McpNfe): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeSettingsGetInput, raw);
    return nfe
      .withSettings(
        ctx,
        'nfe.documents.view',
        (settings): Promise<NfeSettingsView> =>
          settings.get(
            params.company_id,
            ctx.activeTenantId,
            executionEnvironment(ctx),
            { check: params.check_sefaz === true },
          ),
      )
      .then(withoutDeprecated);
  };
}

export function createNfeSettingsUpdateHandler(nfe: McpNfe): Handler {
  return async (raw, ctx) => {
    const params = await parse(NfeSettingsUpdateInput, raw);
    return nfe
      .withSettings(ctx, 'nfe.documents.manage', (settings) =>
        settings.update(
          params.company_id,
          ctx.activeTenantId,
          executionEnvironment(ctx),
          {
            stateRegistration: params.state_registration,
            crt: params.crt,
            defaultSeries: params.default_series,
            nfceDefaultSeries: params.nfce_default_series,
            defaultNatOp: params.default_nat_op,
            defaultCsosn: params.default_csosn,
            pCredSN: params.p_cred_sn,
            defaultOrigin: params.default_origin,
          },
        ),
      )
      .then(withoutDeprecated);
  };
}
