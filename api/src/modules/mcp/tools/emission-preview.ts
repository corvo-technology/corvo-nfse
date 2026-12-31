import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { EmissionRouterService } from '@/modules/invoice-schedule/application/emission-router.service';
import type { InvoiceSchedule } from '@/modules/invoice-schedule/domain/invoice-schedule';
import type { Invoice } from '@/modules/invoice/domain/invoice';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import { DEFAULT_SERVICE_CODE } from '@/modules/invoice/infra/fiscal/service-defaults';
import { previewResult, type PreviewResult } from './confirmation';

/** What the previews need to name the issuing company. */
export type PreviewCompanies = Pick<CompanyService, 'findById'>;

const SAO_PAULO_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
});

export const todayInBrazil = (): string => SAO_PAULO_DATE.format(new Date());

/** Drops what is empty, so a preview only lists what the note will carry. */
export function compact<T>(value: T): T {
  if (Array.isArray(value))
    return value.map((item: unknown) => compact(item)) as T;
  if (!value || typeof value !== 'object' || value instanceof Date)
    return value;
  const entries = Object.entries(value)
    .map(([key, item]) => [key, compact<unknown>(item)] as const)
    .filter(
      ([, item]) =>
        item !== undefined &&
        item !== null &&
        item !== '' &&
        !(isPlainObject(item) && Object.keys(item).length === 0),
    );
  return Object.fromEntries(entries) as T;
}

const isPlainObject = (value: unknown): value is object =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);

export async function companySnapshot(
  companies: PreviewCompanies,
  companyId: string,
  ctx: AuthContext,
) {
  const company = await companies.findById(
    companyId,
    ctx.activeTenantId,
    executionEnvironment(ctx),
  );
  return company.toSnapshot();
}

type CompanyData = Awaited<ReturnType<typeof companySnapshot>>;

const companyView = (snapshot: CompanyData) => ({
  company_id: snapshot.id,
  legal_name: snapshot.legalName,
  tax_id: snapshot.taxId,
});

export async function previewCompany(
  companies: PreviewCompanies,
  companyId: string,
  ctx: AuthContext,
) {
  return companyView(await companySnapshot(companies, companyId, ctx));
}

/** What a note issued from a saved invoice will carry. */
export function invoiceContent(invoice: Invoice) {
  const note = invoice.toSnapshot();
  const customer = note.customerSnapshot;
  const service = note.serviceSnapshot;
  return compact({
    customer: customer && {
      name: customer.name,
      tax_id: customer.taxId,
      email: customer.email,
      address: customer.address,
      foreign: customer.foreign,
    },
    amount: note.amount,
    discount: note.discount,
    deduction: note.deduction,
    currency: 'BRL',
    service: {
      code: service.code,
      description: service.description,
      municipality_code: service.municipalityCode,
      service_profile_id: service.serviceProfileId,
    },
    purchase_order: service.purchaseOrder,
    notes: service.notes,
    foreign_trade: service.foreignTrade,
    // Retentions and the rest of the tax block, as they go in the DPS.
    fiscal: service.fiscal,
    competence_date: note.competenceDate.toISOString().slice(0, 10),
    external_id: note.externalId,
    send_email: note.emailSnapshot?.send ?? false,
  });
}

/**
 * What the next run of a schedule will issue. The service code and the municipality left out of
 * the stored body come from the company on the day it runs, so they are resolved here.
 */
export async function scheduleContent(
  schedule: InvoiceSchedule,
  companies: PreviewCompanies,
  ctx: AuthContext,
) {
  const { kind, frequency, nextRunOn, endsOn, companyId, documentType } =
    schedule.props;
  const company = await companySnapshot(companies, companyId, ctx);
  const timing = {
    kind,
    frequency,
    next_run_on: nextRunOn,
    ends_on: endsOn,
  };
  if (documentType === 'nfe')
    return compact({
      type: 'nfe',
      company: companyView(company),
      ...goodsSummary(schedule.props.invoiceInput),
      ...timing,
    });
  const body = schedule.props.invoiceInput as unknown as CreateInvoiceDto;
  const { customer, service } = body;
  return compact({
    type: 'nfse',
    company: companyView(company),
    customer: customer && {
      name: customer.name,
      tax_id: customer.taxId,
      email: customer.email,
      address: customer.address,
      foreign: customer.foreign,
    },
    amount: body.amount,
    discount: body.discount,
    deduction: body.deduction,
    currency: 'BRL',
    service: {
      code: service?.code ?? company.defaultServiceCode ?? DEFAULT_SERVICE_CODE,
      description: service?.description,
      municipality_code: service?.municipalityCode ?? company.municipalityCode,
      service_profile_id: service?.serviceProfileId,
    },
    purchase_order: body.purchaseOrder,
    notes: body.notes,
    foreign_trade: service?.foreignTrade,
    fiscal: service?.fiscal,
    external_id: body.externalId,
    send_email: body.options?.email?.send ?? body.email ?? false,
    ...timing,
  });
}

/** The preview of one NFS-e (immediate, scheduled or recurring): checked, nothing written. */
export async function previewNfse(
  emitter: Pick<EmissionRouterService, 'preview'>,
  companies: PreviewCompanies,
  dto: CreateInvoiceDto,
  ctx: AuthContext,
  idempotencyKey: string | undefined,
  extra: Record<string, unknown> = {},
): Promise<PreviewResult<object>> {
  const result = await emitter.preview(dto, ctx.tenantId, ctx, idempotencyKey);
  if (result.kind === 'schedule') {
    const { next_run_on: firstRunOn, ...content } = await scheduleContent(
      result.schedule,
      companies,
      ctx,
    );
    return previewResult(
      compact({
        action: 'schedule',
        environment: executionEnvironment(ctx),
        ...content,
        first_run_on: firstRunOn,
        ...extra,
        ...(result.replay ? { already_done: true } : {}),
      }),
    );
  }
  const note = result.invoice.toSnapshot();
  return previewResult({
    action: 'issue',
    type: 'nfse',
    environment: executionEnvironment(ctx),
    company: await previewCompany(companies, note.companyId, ctx),
    ...invoiceContent(result.invoice),
    ...(result.warnings ? { warnings: result.warnings } : {}),
    ...extra,
    // The idempotency key already issued it: confirming only answers with that note.
    ...(result.replay
      ? {
          already_done: true,
          invoice_id: result.invoice.id,
          status: note.status,
        }
      : {}),
  });
}

interface GoodsBody {
  recipient?: {
    name?: string;
    taxId?: string;
    email?: string;
    stateRegistration?: string;
    address?: object;
  } | null;
  items?: { description?: string; quantity?: number; unitPrice?: number }[];
  payments?: { tPag?: string; amount?: number }[];
  intermediary?: { cnpj?: string; id?: string } | null;
  modFrete?: number | string;
  change?: number;
  natOp?: string;
  additionalInfo?: string;
  externalId?: string;
  sendEmail?: boolean;
}

/** What a preview shows of an NF-e or NFC-e body that was already validated. */
export function goodsSummary(body: unknown) {
  const goods = body as GoodsBody;
  const recipient = goods.recipient;
  // The validation requires the payments minus the change to equal the total of the note.
  const paid = (goods.payments ?? []).reduce(
    (sum, payment) => sum + Math.round((payment.amount ?? 0) * 100),
    0,
  );
  return compact({
    customer: recipient && {
      name: recipient.name,
      tax_id: recipient.taxId,
      email: recipient.email,
      state_registration: recipient.stateRegistration,
      address: recipient.address,
    },
    amount: (paid - Math.round((goods.change ?? 0) * 100)) / 100,
    currency: 'BRL',
    items: (goods.items ?? []).map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unit_price: item.unitPrice,
    })),
    payments: (goods.payments ?? []).map((payment) => ({
      method: payment.tPag,
      amount: payment.amount,
    })),
    change: goods.change,
    intermediary: goods.intermediary,
    freight_mode: goods.modFrete,
    nature_of_operation: goods.natOp,
    additional_info: goods.additionalInfo,
    external_id: goods.externalId,
    send_email: goods.sendEmail,
  });
}
