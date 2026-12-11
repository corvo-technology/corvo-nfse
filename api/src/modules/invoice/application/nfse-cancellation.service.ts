import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { CompanyService } from '@/modules/company/application/company.service';
import { CertificateResolver } from '@/modules/certificate/application/certificate-resolver';
import { NfseProviderFactory } from '@/infra/external/nfse/nfse-provider.factory';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '../domain/invoice.repository';
import type { Invoice } from '../domain/invoice';
import type { Company } from '@/modules/company/domain/company';
import type { ResolvedCertificate } from '@/modules/certificate/domain/resolved-certificate';
import { InvoiceLifecycleService } from './invoice-lifecycle.service';
import { InvoiceWebhookPublisher } from './invoice-webhook.publisher';
import type { FiscalJobData } from './nfse-workflow.service';
import type { FiscalCancelResult } from '@/infra/external/nfse/nfse-fiscal-provider';
import {
  sefinRefusalFacts,
  type SefinRefusalFacts,
} from '@/infra/external/nfse/sefin-refusal';
import { isProxyAuthorizationRefusal } from '@/modules/certificate/domain/proxy-assumptions';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import {
  PROXY_NOT_AUTHORIZED_CODE,
  PROXY_NOT_AUTHORIZED_HINT,
  isKnownRejectionCode,
} from '../domain/rejection-reason-text';

/** Sends the cancellation event of a `cancelling` invoice and records the Sefin outcome. */
@Injectable()
export class NfseCancellationService {
  private readonly logger = new Logger(NfseCancellationService.name);

  constructor(
    @Inject(INVOICE_REPOSITORY) private readonly invoices: IInvoiceRepository,
    private readonly companies: CompanyService,
    private readonly certificates: CertificateResolver,
    private readonly providers: NfseProviderFactory,
    private readonly lifecycle: InvoiceLifecycleService,
    private readonly webhooks: InvoiceWebhookPublisher,
    @Optional() private readonly companyRepo?: ICompanyRepository,
  ) {}

  async process(data: FiscalJobData): Promise<void> {
    return runWithTenant(data.tenantId, () => this.processTenant(data));
  }

  private async processTenant(data: FiscalJobData): Promise<void> {
    const invoice = await this.invoices.findByIdAndTenantId(
      data.invoiceId,
      data.tenantId,
    );
    if (!invoice || invoice.status !== 'cancelling') return;
    const reason = invoice.cancellationReason;
    if (!reason?.description || !invoice.accessKey)
      throw new Error('Cancelling invoice lacks reason or access key');
    const company = await this.companies.findById(
      invoice.companyId,
      invoice.tenantId,
      invoice.environment,
    );
    const credentials = await this.credentials(invoice, company);
    if (
      credentials.certificateId &&
      invoice.recordCancellationCertificate(credentials.certificateId)
    )
      await this.invoices.saveSigningTrace(invoice);
    const proxy = credentials.source === 'proxy';
    let result: FiscalCancelResult;
    try {
      result = await this.providers.resolve(invoice.environment).cancel({
        invoiceId: invoice.id,
        tenantId: invoice.tenantId,
        accessKey: invoice.accessKey,
        environment: invoice.environment,
        pfxBuffer: credentials.pfxBuffer,
        p12Password: credentials.password,
        eventAuthor: credentials.eventAuthor,
        reason: reason.code,
        description: reason.description,
      });
    } catch (error: unknown) {
      // A missing procuração is the Sefin's own definitive answer: no retry will fix it.
      const facts = sefinRefusalFacts(error);
      if (!proxy || !this.isRefusal(facts)) throw error;
      return this.rejectForMissingProxy(invoice, company, credentials);
    }
    if (
      proxy &&
      result.status === 'rejected' &&
      this.isRefusal({
        ...(result.refusal ?? { sefinResponse: true, errors: [] }),
        errors: [
          ...(result.refusal?.errors ?? []),
          { codigo: result.errorCode, descricao: result.errorMessage },
        ],
      })
    )
      return this.rejectForMissingProxy(invoice, company, credentials);
    if (result.status === 'pending')
      throw new Error(`Cancellation pending at Sefin: ${result.errorMessage}`);
    if (result.status === 'cancelled') {
      if (proxy)
        await this.noteProxyStatus(invoice, credentials.certificateId, 'ok');
      await this.lifecycle.transition(invoice, invoice.confirmCancellation());
      await this.webhooks.publish(invoice, 'nfse.invoice.cancelled', {
        reason: reason.code,
      });
      return;
    }
    await this.lifecycle.transition(
      invoice,
      invoice.rejectCancellation(result.errorCode, result.errorMessage),
    );
    await this.webhooks.publish(invoice, 'nfse.invoice.cancellation_rejected', {
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
    });
  }

  /**
   * Every attempt failed (Sefin down, throttled or still pending). The note may well still be valid
   * at the portal, so it goes back to `authorized` with the error, the same state a rejection
   * leaves it in: the owner is told by webhook and can request the cancellation again.
   */
  async handleExhausted(data: FiscalJobData, error: Error): Promise<void> {
    await runWithTenant(data.tenantId, async () => {
      const invoice = await this.invoices.findByIdAndTenantId(
        data.invoiceId,
        data.tenantId,
      );
      if (!invoice || invoice.status !== 'cancelling') return;
      const errorCode = 'CANCELLATION_PROCESSING_FAILED';
      const errorMessage =
        `A nota ainda pode estar válida no portal; tente cancelar de novo. Detalhe: ${error.message}`.slice(
          0,
          300,
        );
      await this.lifecycle.transition(
        invoice,
        invoice.rejectCancellation(errorCode, errorMessage),
      );
      await this.webhooks.publish(
        invoice,
        'nfse.invoice.cancellation_rejected',
        { errorCode, errorMessage },
      );
    });
  }

  private isRefusal(facts: SefinRefusalFacts): boolean {
    if (facts.errors.some((e) => isKnownRejectionCode(e.codigo))) return false;
    return isProxyAuthorizationRefusal({
      certificateSource: 'proxy',
      httpStatus: facts.httpStatus,
      sefinResponse: facts.sefinResponse,
      errors: facts.errors,
    });
  }

  /** The cancellation is refused with the fix and the company is marked; the invoice stays authorized. */
  private async rejectForMissingProxy(
    invoice: Invoice,
    company: Company,
    credentials: Pick<ResolvedCertificate, 'holder'> & {
      certificateId?: string;
    },
  ): Promise<void> {
    const message = `O certificado de ${credentials.holder.name} não tem procuração de ${company.legalName} para NFS-e. ${PROXY_NOT_AUTHORIZED_HINT}`;
    await this.noteProxyStatus(
      invoice,
      credentials.certificateId,
      'problem',
      message,
    );
    await this.lifecycle.transition(
      invoice,
      invoice.rejectCancellation(PROXY_NOT_AUTHORIZED_CODE, message),
    );
    await this.webhooks.publish(invoice, 'nfse.invoice.cancellation_rejected', {
      errorCode: PROXY_NOT_AUTHORIZED_CODE,
      errorMessage: message,
    });
  }

  /** Writes only for the certificate that signed this cancellation (see `recordProxyStatus`). */
  private async noteProxyStatus(
    invoice: Invoice,
    certificateId: string | undefined,
    status: 'ok' | 'problem',
    error?: string,
  ): Promise<void> {
    if (!certificateId) return;
    try {
      await this.companyRepo?.recordProxyStatus(
        invoice.companyId,
        invoice.tenantId,
        invoice.environment,
        certificateId,
        status,
        error,
      );
    } catch (cause: unknown) {
      this.logger.warn(
        { err: cause, invoiceId: invoice.id },
        'Could not record the procuração status of the company',
      );
    }
  }

  private credentials(
    invoice: Invoice,
    company: Company,
  ): Promise<
    Pick<
      ResolvedCertificate,
      'pfxBuffer' | 'password' | 'eventAuthor' | 'source' | 'holder'
    > & { certificateId?: string }
  > {
    // Only the simulator runs without a certificate: test invoices live in the Produção Restrita now.
    return this.providers.isSimulated(invoice.environment)
      ? Promise.resolve({
          pfxBuffer: Buffer.alloc(0),
          password: '',
          eventAuthor: { cnpj: company.taxId },
          source: 'own' as const,
          holder: { taxId: company.taxId, kind: 'cnpj' as const, name: '' },
        })
      : this.certificates.forCompany(
          company.id,
          invoice.tenantId,
          invoice.environment,
          'nfse.cancel',
        );
  }
}
