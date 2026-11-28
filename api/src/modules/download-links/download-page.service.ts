import { Inject, Injectable } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '@/modules/invoice/domain/invoice.repository';
import { InvoiceService } from '@/modules/invoice/application/invoice.service';
import { INfeDocumentRepository } from '@/modules/nfe/domain/nfe-document.repository';
import { NfeFilesService } from '@/modules/nfe/application/nfe-files.service';
import { formatBrl } from '@/shared/utils/currency';
import { DownloadLinkService } from './download-link.service';
import type { DownloadLinkRecord } from './infra/download-link.repository';
import type { DownloadView } from './http/download-page.html';

const dateBr = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
});

export type DownloadFormat = 'pdf' | 'xml';

/**
 * What the public page needs from the rest of the app. The token only names the workspace and the
 * note; from there every read runs under that workspace (`runWithTenant`), like any other request.
 */
@Injectable()
export class DownloadPageService {
  constructor(
    private readonly links: DownloadLinkService,
    @Inject(INVOICE_REPOSITORY)
    private readonly invoices: IInvoiceRepository,
    private readonly invoiceService: InvoiceService,
    @Inject(INfeDocumentRepository)
    private readonly documents: INfeDocumentRepository,
    private readonly nfeFiles: NfeFilesService,
    private readonly companies: ICompanyRepository,
  ) {}

  /** The note of a token, or null for an unknown or revoked token (or a note that is gone). */
  async view(token: string): Promise<DownloadView | null> {
    const link = await this.links.resolve(token);
    if (!link) return null;
    return runWithTenant(link.tenantId, () => this.load(link));
  }

  /** A short-lived address of the file, or null when the note is not open for download. */
  async fileUrl(
    token: string,
    format: DownloadFormat,
  ): Promise<{ url: string } | 'not-found' | 'closed'> {
    const link = await this.links.resolve(token);
    if (!link) return 'not-found';
    return runWithTenant(link.tenantId, async () => {
      const view = await this.load(link);
      if (!view) return 'not-found';
      if (view.state !== 'available') return 'closed';
      const signed =
        link.kind === 'nfse'
          ? await this.invoiceService.getDownloadUrl(
              link.invoiceId,
              link.tenantId,
              format,
              link.environment,
            )
          : await this.nfeFiles.downloadUrl(
              link.invoiceId,
              link.tenantId,
              link.environment,
              format,
            );
      return { url: signed.url };
    });
  }

  private load(link: DownloadLinkRecord): Promise<DownloadView | null> {
    return link.kind === 'nfse' ? this.loadNfse(link) : this.loadNfe(link);
  }

  private async issuer(
    companyId: string,
    link: DownloadLinkRecord,
  ): Promise<string | null> {
    const company = await this.companies.findByIdAndTenantId(
      companyId,
      link.tenantId,
      link.environment,
    );
    return company ? company.tradeName?.trim() || company.legalName : null;
  }

  private async loadNfse(
    link: DownloadLinkRecord,
  ): Promise<DownloadView | null> {
    const invoice = await this.invoices.findByIdAndTenantId(
      link.invoiceId,
      link.tenantId,
      link.environment,
    );
    if (!invoice || !invoice.wasAuthorized) return null;
    const s = invoice.toSnapshot();
    const issuer = await this.issuer(s.companyId, link);
    if (!issuer) return null;
    const cancelled = invoice.status === 'cancelled';
    const cancelling = invoice.status === 'cancelling';
    return {
      kind: 'nfse',
      issuer,
      number: String(s.nfseNumber ?? ''),
      amount: formatBrl(Number(s.amount)),
      issueDate: dateBr.format(s.issuedAt ?? s.authorizedAt ?? new Date()),
      state: cancelled ? 'cancelled' : cancelling ? 'cancelling' : 'available',
      cancelledAt:
        cancelled && s.cancelledAt ? dateBr.format(s.cancelledAt) : undefined,
      isTest: link.environment === 'test',
    };
  }

  private async loadNfe(
    link: DownloadLinkRecord,
  ): Promise<DownloadView | null> {
    const doc = await this.documents.findById(
      link.invoiceId,
      link.tenantId,
      link.environment,
    );
    if (!doc) return null;
    const s = doc.toSnapshot();
    if (!s.authorizedAt) return null;
    const issuer = await this.issuer(s.companyId, link);
    if (!issuer) return null;
    const cancelled = s.status === 'cancelled';
    let cancelledAt: string | undefined;
    if (cancelled) {
      const history = await this.documents.history(doc.id, link.tenantId);
      const entry = history.find((h) => h.toStatus === 'cancelled');
      cancelledAt = entry ? dateBr.format(entry.createdAt) : undefined;
    }
    return {
      kind: link.kind,
      issuer,
      number: String(s.number ?? ''),
      amount: formatBrl(Number(s.totals.vNF)),
      issueDate: dateBr.format(s.issuedAt ?? s.authorizedAt),
      state: cancelled
        ? 'cancelled'
        : s.status === 'cancelling'
          ? 'cancelling'
          : 'available',
      cancelledAt,
      isTest: link.environment === 'test',
    };
  }
}
