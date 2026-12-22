import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { EmissionRouterService } from '@/modules/invoice-schedule/application/emission-router.service';
import type { InvoiceSchedule } from '@/modules/invoice-schedule/domain/invoice-schedule';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import { previewResult, type PreviewResult } from './confirmation';

/** What the previews need to name the issuing company. */
export type PreviewCompanies = Pick<CompanyService, 'findById'>;

const SAO_PAULO_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
});

export const todayInBrazil = (): string => SAO_PAULO_DATE.format(new Date());

export async function previewCompany(
  companies: PreviewCompanies,
  companyId: string,
  ctx: AuthContext,
) {
  const company = await companies.findById(
    companyId,
    ctx.activeTenantId,
    executionEnvironment(ctx),
  );
  const snapshot = company.toSnapshot();
  return {
    company_id: snapshot.id,
    legal_name: snapshot.legalName,
    tax_id: snapshot.taxId,
  };
}

function scheduleView(schedule: InvoiceSchedule) {
  const { kind, frequency, nextRunOn, endsOn } = schedule.props;
  return { kind, frequency, first_run_on: nextRunOn, ends_on: endsOn };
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
    const body = result.schedule.props
      .invoiceInput as unknown as CreateInvoiceDto;
    return previewResult({
      action: 'schedule',
      type: 'nfse',
      environment: executionEnvironment(ctx),
      company: await previewCompany(
        companies,
        result.schedule.props.companyId,
        ctx,
      ),
      customer: body.customer
        ? {
            name: body.customer.name ?? null,
            tax_id: body.customer.taxId ?? null,
          }
        : null,
      amount: body.amount,
      currency: 'BRL',
      service: {
        code: body.service?.code ?? null,
        description: body.service?.description ?? null,
      },
      ...scheduleView(result.schedule),
      ...extra,
      ...(result.replay ? { already_done: true } : {}),
    });
  }
  const note = result.invoice.toSnapshot();
  const customer = note.customerSnapshot;
  return previewResult({
    action: 'issue',
    type: 'nfse',
    environment: executionEnvironment(ctx),
    company: await previewCompany(companies, note.companyId, ctx),
    customer: customer
      ? { name: customer.name ?? null, tax_id: customer.taxId ?? null }
      : null,
    amount: note.amount,
    discount: note.discount ?? null,
    deduction: note.deduction ?? null,
    currency: 'BRL',
    service: {
      code: note.serviceSnapshot.code,
      description: note.serviceSnapshot.description,
      municipality_code: note.serviceSnapshot.municipalityCode,
    },
    competence_date: note.competenceDate.toISOString().slice(0, 10),
    send_email: dto.options?.email?.send ?? false,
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
  recipient?: { name?: string; taxId?: string } | null;
  items?: { description?: string; quantity?: number; unitPrice?: number }[];
  payments?: { amount?: number }[];
  change?: number;
  natOp?: string;
}

/** What a preview shows of an NF-e or NFC-e body that was already validated. */
export function goodsSummary(body: unknown) {
  const goods = body as GoodsBody;
  // The validation requires the payments minus the change to equal the total of the note.
  const paid = (goods.payments ?? []).reduce(
    (sum, payment) => sum + Math.round((payment.amount ?? 0) * 100),
    0,
  );
  return {
    customer: goods.recipient
      ? {
          name: goods.recipient.name ?? null,
          tax_id: goods.recipient.taxId ?? null,
        }
      : null,
    amount: (paid - Math.round((goods.change ?? 0) * 100)) / 100,
    currency: 'BRL',
    items: (goods.items ?? []).map((item) => ({
      description: item.description ?? null,
      quantity: item.quantity ?? null,
      unit_price: item.unitPrice ?? null,
    })),
    ...(goods.natOp ? { nature_of_operation: goods.natOp } : {}),
  };
}
