import { Inject, Injectable, Logger } from '@nestjs/common';
import { CompanyService } from '@/modules/company/application/company.service';
import { TenantRecipientsService } from '@/modules/credits-alerts/tenant-recipients.service';
import { EmailService } from '@/modules/email/application/email.service';
import type { InvoiceSchedule } from '../domain/invoice-schedule';
import {
  ScheduleFailureNotifier,
  type FailedScheduleItem,
} from '../domain/schedule-failure.notifier';

const BRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/** E-mails the workspace's admins and billing members about a schedule that could not run. */
@Injectable()
export class ScheduleEmailNotifier extends ScheduleFailureNotifier {
  private readonly logger = new Logger(ScheduleEmailNotifier.name);

  constructor(
    private readonly recipients: TenantRecipientsService,
    private readonly email: EmailService,
    @Inject(CompanyService)
    private readonly companies: Pick<CompanyService, 'findById'>,
  ) {
    super();
  }

  async retryNotice(
    tenantId: string,
    items: FailedScheduleItem[],
  ): Promise<void> {
    const to = await this.recipients.emailsFor(tenantId);
    if (to.length === 0) return this.noRecipients(tenantId);
    // A certificate problem is fixed on the company's page, a missing power of attorney on the
    // company's page too (with its own wording), anything else on billing: one e-mail per kind.
    const procuration = items.filter((i) => isProcurationCode(i.code));
    const certificate = items.filter(
      (i) => !isProcurationCode(i.code) && isCertificateCode(i.code),
    );
    const others = items.filter((i) => !isCertificateCode(i.code));
    if (others.length > 0) await this.sendRetry(to, others);
    for (const [group, label] of [
      [certificate, undefined],
      [procuration, PROCURATION_BUTTON],
    ] as const) {
      if (group.length === 0) continue;
      const companies = new Set(group.map((i) => i.schedule.props.companyId));
      await this.sendRetry(
        to,
        group,
        companies.size === 1 ? [...companies][0] : null,
        label,
      );
    }
  }

  private async sendRetry(
    to: string[],
    items: FailedScheduleItem[],
    certificateCompanyId?: string | null,
    certificateLabel?: string,
  ): Promise<void> {
    const lines = await Promise.all(items.map((item) => this.describe(item)));
    const reason = [...new Set(items.map(reasonText))].join('; ');
    for (const address of to)
      await this.email.enqueueScheduleRetry({
        to: address,
        count: items.length,
        schedules: lines.join('; '),
        reason,
        ...(certificateCompanyId !== undefined ? { certificateCompanyId } : {}),
        ...(certificateLabel ? { certificateLabel } : {}),
      });
  }

  async paused(item: FailedScheduleItem): Promise<void> {
    const { tenantId } = item.schedule.props;
    const to = await this.recipients.emailsFor(tenantId);
    if (to.length === 0) return this.noRecipients(tenantId);
    const companyName = await this.companyName(item.schedule);
    const amount = formatAmount(item.schedule);
    for (const address of to)
      await this.email.enqueueSchedulePaused({
        to: address,
        companyName,
        amount: amount ?? '',
        reason: reasonText(item),
        ...(isCertificateCode(item.code)
          ? {
              certificateCompanyId: item.schedule.props.companyId,
              ...(isProcurationCode(item.code)
                ? { certificateLabel: PROCURATION_BUTTON }
                : {}),
            }
          : {}),
      });
  }

  private async describe(item: FailedScheduleItem): Promise<string> {
    const name = await this.companyName(item.schedule);
    const amount = formatAmount(item.schedule);
    return amount ? `${name} (${amount})` : name;
  }

  private async companyName(schedule: InvoiceSchedule): Promise<string> {
    try {
      const company = await this.companies.findById(
        schedule.props.companyId,
        schedule.props.tenantId,
        schedule.props.environment,
      );
      return company.tradeName?.trim() || company.legalName;
    } catch {
      return 'sua empresa';
    }
  }

  private noRecipients(tenantId: string): void {
    this.logger.warn({
      event: 'invoice_schedule_notice_no_recipients',
      tenantId,
    });
  }
}

/** The refusal came from the company's digital certificate (expired, missing, invalid, wrong CNPJ). */
export function isCertificateCode(code: string): boolean {
  return /CERTIFICATE/i.test(code) || isProcurationCode(code);
}

/** The accountant's office certificate is fine, but the company did not grant the power of attorney. */
function isProcurationCode(code: string): boolean {
  return /NFSE_PROXY_NOT_AUTHORIZED/i.test(code);
}

const PROCURATION_BUTTON = 'Ver a procuração da empresa';

/** Refusals whose message the API already writes in Portuguese (ours, the city's, Receita's or SEFAZ's). */
const PORTUGUESE_REASON_CODE =
  /^(ERROR_)?(E\d{4}|STATE_REGISTRATION_NOT_ENABLED|COMPANY_NFE_INCOMPLETE|UF_NOT_ENABLED|NFE_PRODUCTION_DISABLED)$/;

const INVALID_DATA =
  'algum dado da nota ou do cadastro da empresa não passou na conferência. Confira o agendamento e o cadastro da empresa';

const REASONS: Record<string, string> = {
  ERROR_VALIDATION: INVALID_DATA,
  ERROR_NFE_VALIDATION_FAILED: INVALID_DATA,
  ERROR_BAD_REQUEST: INVALID_DATA,
  ERROR_COMPANY_NOT_READY:
    'o cadastro da empresa está incompleto. Complete o cadastro para voltar a emitir',
  ERROR_COMPANY_BLOCKED: 'a empresa está bloqueada',
  ERROR_COMPANY_NOT_FOUND: 'a empresa deste agendamento não foi encontrada',
  ERROR_TAX_REGIME_NOT_SUPPORTED:
    'a Corvo emite notas só para empresas MEI ou do Simples Nacional. Confira o regime no cadastro da empresa',
};

const UNKNOWN_REASON =
  'não foi possível emitir, e o motivo está no agendamento, no painel';

/**
 * The e-mail is in Portuguese only, so the API's English message never reaches it. The batch
 * reports billing refusals as `monthly_limit_exceeded`, `daily_limit_exceeded` and `plan_blocked`
 * (with or without the ERROR_ prefix); the HTTP path as ERROR_QUOTA_EXCEEDED.
 */
function reasonText(item: FailedScheduleItem): string {
  if (/CERTIFICATE_EXPIRED/i.test(item.code))
    return 'o certificado digital venceu. Envie um novo certificado para voltar a emitir';
  if (/CERTIFICATE_NOT_FOUND/i.test(item.code))
    return 'a empresa está sem certificado digital ativo. Envie o certificado para voltar a emitir';
  if (/PROXY_CERTIFICATE_NOT_ALLOWED/i.test(item.code))
    return 'NF-e e NFC-e precisam do certificado digital próprio da empresa, não do certificado do escritório. Envie o certificado da empresa para voltar a emitir';
  if (isProcurationCode(item.code))
    return 'a empresa ainda não deu procuração ao escritório no Portal da Receita (Procuração Eletrônica). Cadastre a procuração para voltar a emitir';
  if (/CERTIFICATE/i.test(item.code))
    return 'o certificado digital não é válido para esta empresa. Envie um novo certificado';
  if (/PLAN_BLOCKED/i.test(item.code))
    return 'o plano está bloqueado (assinatura pendente ou carência vencida)';
  if (/WORKSPACE_LIMIT/i.test(item.code))
    return 'o limite mensal de notas deste workspace foi atingido';
  if (/DAILY_LIMIT/i.test(item.code))
    return 'o limite diário de emissão foi atingido';
  if (/MONTHLY_LIMIT|QUOTA|CREDIT/i.test(item.code))
    return 'não há notas disponíveis na sua conta';
  return otherReason(item);
}

function otherReason({ code, reason }: FailedScheduleItem): string {
  if (PORTUGUESE_REASON_CODE.test(code)) return reason;
  return REASONS[code] ?? UNKNOWN_REASON;
}

/** The invoice's total, from `amount` or from the itemized services. */
function formatAmount(schedule: InvoiceSchedule): string | null {
  const input = schedule.props.invoiceInput;
  let total: number | null =
    typeof input.amount === 'number' ? input.amount : null;
  if (total === null && Array.isArray(input.items))
    total = (input.items as Array<Record<string, unknown>>).reduce(
      (sum, item) =>
        sum + Number(item.quantity ?? 0) * Number(item.unitPrice ?? 0),
      0,
    );
  if (total === null && Array.isArray(input.services))
    total = (input.services as Array<Record<string, unknown>>).reduce(
      (sum, service) =>
        sum + Number(service.quantity ?? 0) * Number(service.unit_price ?? 0),
      0,
    );
  return total === null ? null : BRL.format(total);
}
