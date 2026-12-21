import { NfseWorkflowService } from '../application/nfse-workflow.service';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { LockPort } from '@/infra/redis/lock.port';
import { LOCK_PORT } from '@/infra/redis/redis.constants';
import {
  DownloadLinkService,
  linksOrAttachments,
  type InvoiceEmailAttachment,
} from '@/modules/download-links/download-link.service';
import {
  DOCUMENT_STORAGE,
  type IDocumentStorage,
} from '@/infra/storage/domain/document-storage';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import {
  INVOICE_REPOSITORY,
  type IInvoiceRepository,
} from '../domain/invoice.repository';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { formatBrl } from '@/shared/utils/currency';
import { nfseDocumentsReadyEmail } from '@/infra/external/email/email-templates';
import {
  EMAIL_PROVIDER,
  NFSE_EMAIL_PROVIDER,
  type EmailProvider,
  PermanentEmailError,
} from '@/infra/external/email/email-provider';
import type { NfseEmailJobData } from '@/infra/queues/nfse-email-job.types';

const LOCK_TTL_MS = 30_000;

function formatDateBr(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
  }).format(date);
}

@Processor('nfse-email')
@Injectable()
export class NfseEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(NfseEmailProcessor.name);

  constructor(
    @Inject(LOCK_PORT) private readonly lockService: LockPort,
    private readonly downloadLinks: DownloadLinkService,
    @Inject(INVOICE_REPOSITORY)
    private readonly invoiceRepo: IInvoiceRepository,
    private readonly companyRepo: ICompanyRepository,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
    private readonly configService: ConfigService,
    private readonly workflow: NfseWorkflowService,
    // Reads the PDF and the XML when they go attached (left out only by tests that build it by hand).
    @Optional()
    @Inject(DOCUMENT_STORAGE)
    private readonly storage?: IDocumentStorage,
    // Second SMTP transport (NFSE_SMTP_URL); null/absent = use the default provider.
    @Optional()
    @Inject(NFSE_EMAIL_PROVIDER)
    private readonly nfseEmailProvider?: EmailProvider | null,
  ) {
    super();
  }

  async process(job: Job<NfseEmailJobData>): Promise<void> {
    const { invoiceId, tenantId, toEmail } = job.data;
    const lockKey = `nfse:email:${invoiceId}`;

    const lock = await this.lockService.acquire(lockKey, {
      ttlMs: LOCK_TTL_MS,
    });
    if (!lock) {
      this.logger.warn(
        `Could not acquire lock for nfse-email ${invoiceId}, skipping`,
      );
      return;
    }

    try {
      const invoice = await this.invoiceRepo.findByIdAndTenantId(
        invoiceId,
        tenantId,
      );
      if (!invoice) {
        this.logger.error(`Invoice ${invoiceId} not found`);
        return;
      }

      if (invoice.status === 'cancelling' || invoice.status === 'cancelled') {
        // No e-mail for a cancelled/cancelling invoice. If the cancellation is
        // rejected and the invoice returns to `authorized`, the recovery
        // scheduler re-enqueues the e-mail (authorized + requested + no status).
        this.logger.debug(
          `Invoice ${invoiceId} is ${invoice.status}, skipping e-mail`,
        );
        return;
      }

      if (invoice.status !== 'authorized' || !invoice.documentsReadyAt)
        throw new Error('Invoice documents are not ready');
      const snapshot = invoice.toSnapshot();
      const customerEmail =
        typeof toEmail === 'string' && toEmail
          ? toEmail
          : snapshot.customerSnapshot?.email;

      if (!customerEmail) {
        this.logger.warn(
          `Invoice ${invoiceId} has no customer email, marking as failed`,
        );
        await this.invoiceRepo.updateEmailStatus(invoiceId, tenantId, 'failed');
        return;
      }

      const nfseNumber = invoice.nfseNumber ?? 0;
      const company = await this.companyRepo.findByIdAndTenantId(
        snapshot.companyId,
        tenantId,
        invoice.environment,
      );
      if (!company) throw new Error('Invoice company not found');
      const senderName = company.tradeName?.trim() || company.legalName;
      const { links, attachments } = await this.linksOrFiles(
        tenantId,
        invoiceId,
        invoice.environment,
        String(nfseNumber),
      );
      const { subject, html, text } = nfseDocumentsReadyEmail({
        companyName: senderName,
        customerName: snapshot.customerSnapshot?.name ?? 'Consumidor',
        amount: formatBrl(Number(snapshot.amount)),
        number: String(nfseNumber),
        issueDate: formatDateBr(snapshot.issuedAt ?? new Date()),
        description: snapshot.serviceSnapshot.description,
        links,
        isTest: invoice.environment === 'test',
      });

      // NFSE_EMAIL_FROM (when set) is the whole From header; otherwise the issuing company's name is the sender name.
      const nfseFrom = this.configService.get<string>('NFSE_EMAIL_FROM');
      await (this.nfseEmailProvider ?? this.emailProvider).send({
        to: [customerEmail],
        ...(nfseFrom ? { from: nfseFrom } : { fromName: senderName }),
        subject,
        html,
        text,
        attachments,
        idempotencyKey: job.id,
      });

      const sentAt = new Date();
      await this.invoiceRepo.updateEmailStatus(
        invoiceId,
        tenantId,
        'sent',
        sentAt,
      );
      await this.workflow.emailSent(invoice, sentAt);
      this.logger.log(
        `NfseEmailProcessor: email sent for invoice ${invoiceId}`,
      );
    } catch (e: unknown) {
      if (e instanceof PermanentEmailError) {
        // A bad address stays bad on every retry: record it now and end the job.
        this.logger.warn(
          { invoiceId, reason: e.message },
          'NfseEmailProcessor: provider refused the e-mail, not retrying',
        );
        const invoice = await this.invoiceRepo.findByIdAndTenantId(
          invoiceId,
          tenantId,
        );
        await this.invoiceRepo.updateEmailStatus(invoiceId, tenantId, 'failed');
        if (invoice) await this.workflow.emailFailed(invoice);
        return;
      }
      this.logger.error(
        { err: e, invoiceId },
        'NfseEmailProcessor: process failed',
      );
      throw e;
    } finally {
      await this.lockService.release(lock);
    }
  }

  /**
   * The permanent link of the note goes in the e-mail instead of the files, unless it only opens on
   * the issuer's machine: then the PDF and the XML go attached.
   */
  private async linksOrFiles(
    tenantId: string,
    invoiceId: string,
    environment: ExecutionEnvironment,
    number: string,
  ) {
    const urls = await this.downloadLinks.urlsFor({
      tenantId,
      environment,
      kind: 'nfse',
      invoiceId,
    });
    const storage = this.storage;
    const result = await linksOrAttachments(
      urls,
      storage
        ? () => this.files(storage, tenantId, invoiceId, environment, number)
        : null,
    );
    if (result.tooLarge)
      // The links only open on this machine, so the customer gets a note they cannot download.
      this.logger.error(
        { invoiceId },
        'NfseEmailProcessor: PDF and XML too large to attach, sending links that only open on this machine',
      );
    // No files: no attachments key at all, as before.
    return {
      links: result.links,
      attachments: result.attachments.length ? result.attachments : undefined,
    };
  }

  /** The PDF and the XML of the note, to go attached. */
  private async files(
    storage: IDocumentStorage,
    tenantId: string,
    invoiceId: string,
    environment: ExecutionEnvironment,
    number: string,
  ): Promise<InvoiceEmailAttachment[]> {
    const [pdf, xml] = await Promise.all([
      storage.getPdf(tenantId, invoiceId, environment),
      storage.getXml(tenantId, invoiceId, environment),
    ]);
    return [
      {
        filename: `nfse-${number}.pdf`,
        content: pdf,
        contentType: 'application/pdf',
      },
      {
        filename: `nfse-${number}.xml`,
        content: Buffer.from(xml, 'utf8'),
        contentType: 'application/xml',
      },
    ];
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<NfseEmailJobData>): Promise<void> {
    const { invoiceId, tenantId } = job.data;
    const maxAttempts = job.opts.attempts ?? 1;

    if (job.attemptsMade >= maxAttempts) {
      this.logger.error(
        `NfseEmailProcessor: all ${maxAttempts} attempts exhausted for invoice ${invoiceId}, marking as failed`,
      );
      const invoice = await this.invoiceRepo.findByIdAndTenantId(
        invoiceId,
        tenantId,
      );
      if (!invoice) return;
      await this.invoiceRepo.updateEmailStatus(invoiceId, tenantId, 'failed');
      await this.workflow.emailFailed(invoice);
    }
  }
}
