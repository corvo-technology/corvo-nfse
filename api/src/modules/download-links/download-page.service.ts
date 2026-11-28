import { Inject, Injectable } from '@nestjs/common';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '@/modules/invoice/domain/invoice.repository';
import { InvoiceService } from '@/modules/invoice/application/invoice.service';
import { INfeDocumentRepository } from '@/modules/nfe/domain/nfe-document.repository';
import { NfeFilesService } from '@/modules/nfe/application/nfe-files.service';
import { DownloadLinkService } from './download-link.service';
import type { DownloadLinkRecord } from './infra/download-link.repository';

export type DownloadFormat = 'pdf' | 'xml';

/**
 * What the public link needs from the rest of the app. The token only names the workspace and the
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
  ) {}

  /** A short-lived address of the file, or null when the note is not open for download. */
  async fileUrl(
    token: string,
    format: DownloadFormat,
  ): Promise<{ url: string } | 'not-found' | 'closed'> {
    const link = await this.links.resolve(token);
    if (!link) return 'not-found';
    return runWithTenant(link.tenantId, async () => {
      const state = await this.load(link);
      if (!state) return 'not-found';
      if (state === 'closed') return 'closed';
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

  /** Whether the note stands, or null when it is gone or was never authorized. */
  private load(link: DownloadLinkRecord): Promise<NoteState | null> {
    return link.kind === 'nfse' ? this.loadNfse(link) : this.loadNfe(link);
  }

  private async loadNfse(link: DownloadLinkRecord): Promise<NoteState | null> {
    const invoice = await this.invoices.findByIdAndTenantId(
      link.invoiceId,
      link.tenantId,
      link.environment,
    );
    if (!invoice || !invoice.wasAuthorized) return null;
    return noteState(invoice.status);
  }

  private async loadNfe(link: DownloadLinkRecord): Promise<NoteState | null> {
    const doc = await this.documents.findById(
      link.invoiceId,
      link.tenantId,
      link.environment,
    );
    if (!doc) return null;
    const s = doc.toSnapshot();
    if (!s.authorizedAt) return null;
    return noteState(s.status);
  }
}

type NoteState = 'available' | 'closed';

const noteState = (status: string): NoteState =>
  status === 'cancelled' || status === 'cancelling' ? 'closed' : 'available';
