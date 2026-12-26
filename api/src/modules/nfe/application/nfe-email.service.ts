import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  nfceAuthorizedEmail,
  nfeAuthorizedEmail,
} from '@/infra/external/email/email-templates';
import {
  EMAIL_PROVIDER,
  type EmailProvider,
  PermanentEmailError,
} from '@/infra/external/email/email-provider';
import {
  DownloadLinkService,
  linksOrAttachments,
} from '@/modules/download-links/download-link.service';
import { NfeFilesService } from './nfe-files.service';
import { ICompanyRepository } from '@/modules/company/domain/company.repository';
import { FiscalWebhookPublisher } from '@/modules/fiscal-core/application/fiscal-webhook.publisher';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { formatBrl } from '@/shared/utils/currency';
import type { NfeDocument } from '../domain/nfe-document';
import { INfeDocumentRepository } from '../domain/nfe-document.repository';
import { keyOf } from './nfe-outcome.service';
import {
  NfeTransitionService,
  documentTypeOf,
  nfeEventName,
} from './nfe-transition.service';

const dateBr = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
});

/**
 * The e-mail of an authorized NF-e or NFC-e to its recipient: the permanent download link of the XML and
 * the DANFE (the DANFCE, for a NFC-e: only when the consumer gave an address), in the
 * same pipeline and template format as the NFS-e one (`[TESTE]` in the subject for a test
 * company). Runs once per NF-e (its outbox message has a dedupe key and the provider call an
 * idempotency key). The recipient's address and the XML never go to a log.
 */
@Injectable()
export class NfeEmailService {
  private readonly logger = new Logger(NfeEmailService.name);

  constructor(
    @Inject(INfeDocumentRepository)
    private readonly documents: INfeDocumentRepository,
    private readonly downloadLinks: DownloadLinkService,
    private readonly companies: ICompanyRepository,
    private readonly transitions: NfeTransitionService,
    private readonly webhooks: FiscalWebhookPublisher,
    // Only the worker has the provider (its module is registered there).
    @Optional() @Inject(EMAIL_PROVIDER) private readonly mailer?: EmailProvider,
    // Reads the DANFE and the XML when they go attached (left out only by tests that build it by hand).
    @Optional() private readonly files?: NfeFilesService,
  ) {}

  /**
   * Sends the e-mail. A refusal of the provider ends it `failed` at once; any other error is
   * thrown for another try, until `lastAttempt`, which ends it `failed` too.
   */
  async send(
    documentId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    lastAttempt: boolean,
  ): Promise<void> {
    const doc = await this.documents.findById(
      documentId,
      tenantId,
      environment,
    );
    if (!doc) return;
    const s = doc.toSnapshot();
    // Never after a cancellation; a second delivery of the message finds it already sent.
    if (s.status !== 'authorized' || s.emailStatus === 'sent') return;
    const to = s.recipient?.email;
    if (!to || !s.documentsReadyAt) return;

    try {
      const sentAt = await this.deliver(doc, to);
      await this.transitions.touch(keyOf(doc), {
        change: (locked) => locked.recordEmail('sent', sentAt),
      });
      await this.publish(doc, 'document.email_sent', {
        emailStatus: 'sent',
        sentAt: sentAt.toISOString(),
      });
      this.logger.log(
        { documentId },
        `${doc.toSnapshot().model === 65 ? 'NFC-e' : 'NF-e'} e-mail sent`,
      );
    } catch (error: unknown) {
      if (!(error instanceof PermanentEmailError) && !lastAttempt) throw error;
      this.logger.warn(
        { documentId, permanent: error instanceof PermanentEmailError },
        'NF-e e-mail failed, not trying again',
      );
      await this.transitions.touch(keyOf(doc), {
        change: (locked) => locked.recordEmail('failed'),
      });
      await this.publish(doc, 'document.email_failed', {
        emailStatus: 'failed',
      });
    }
  }

  /**
   * The e-mail sent again, because the customer asked (`emailId` is the request). Unlike `send` it
   * goes even when the first e-mail was sent; a refusal or the last failed try ends it `failed`
   * only when nothing was ever sent, so a note that was delivered keeps saying so.
   */
  async resend(
    documentId: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    request: { emailId: string; toEmail?: string },
    lastAttempt: boolean,
  ): Promise<void> {
    const doc = await this.documents.findById(
      documentId,
      tenantId,
      environment,
    );
    if (!doc) return;
    const s = doc.toSnapshot();
    const to = request.toEmail ?? s.recipient?.email;
    if (s.status !== 'authorized' || !s.documentsReadyAt || !to) return;

    try {
      const sentAt = await this.deliver(doc, to, request.emailId);
      await this.transitions.touch(keyOf(doc), {
        change: (locked) => locked.recordEmail('sent', sentAt),
      });
      await this.publish(doc, 'document.email_sent', {
        emailStatus: 'sent',
        sentAt: sentAt.toISOString(),
      });
    } catch (error: unknown) {
      if (!(error instanceof PermanentEmailError) && !lastAttempt) throw error;
      this.logger.warn(
        { documentId, permanent: error instanceof PermanentEmailError },
        'NF-e e-mail resend failed, not trying again',
      );
      if (s.emailStatus !== 'sent')
        await this.transitions.touch(keyOf(doc), {
          change: (locked) => locked.recordEmail('failed'),
        });
      await this.publish(doc, 'document.email_failed', {
        emailStatus: 'failed',
      });
    }
  }

  private async deliver(
    doc: NfeDocument,
    to: string,
    emailId?: string,
  ): Promise<Date> {
    if (!this.mailer) throw new Error('The e-mail provider is not available');
    const s = doc.toSnapshot();
    const isNfce = s.model === 65;
    const { links, attachments } = await this.linksOrFiles(doc, isNfce);
    const company = await this.companies.findByIdAndTenantId(
      s.companyId,
      s.tenantId,
      s.environment,
    );
    if (!company) throw new Error('NF-e company not found');
    const number = String(s.number ?? '');
    const template = isNfce ? nfceAuthorizedEmail : nfeAuthorizedEmail;
    const { subject, html, text } = template({
      companyName: company.tradeName ?? company.legalName,
      customerName: s.recipient?.name ?? '',
      amount: formatBrl(Number(s.totals.vNF)),
      number,
      series: String(s.series ?? ''),
      issueDate: dateBr.format(s.issuedAt ?? s.authorizedAt ?? new Date()),
      accessKey: s.accessKey ?? '-',
      links,
      isTest: s.environment === 'test',
    });
    await this.mailer.send({
      to: [to],
      subject,
      html,
      text,
      ...(attachments.length ? { attachments } : {}),
      idempotencyKey: `${isNfce ? 'nfce' : 'nfe'}-email-${doc.id}${emailId ? `-${emailId}` : ''}`,
    });
    return new Date();
  }

  /**
   * The permanent link of the note goes in the e-mail instead of the files, unless it only opens on
   * the issuer's machine: then the DANFE and the XML go attached.
   */
  private async linksOrFiles(doc: NfeDocument, isNfce: boolean) {
    const urls = await this.downloadLinks.urlsFor({
      tenantId: doc.tenantId,
      environment: doc.environment,
      kind: isNfce ? 'nfce' : 'nfe',
      invoiceId: doc.id,
    });
    const files = this.files;
    const { links, attachments, tooLarge } = await linksOrAttachments(
      urls,
      files
        ? () =>
            Promise.all(
              (['pdf', 'xml'] as const).map(async (format) => {
                const file = await files.read(
                  doc.id,
                  doc.tenantId,
                  doc.environment,
                  format,
                );
                return {
                  filename: file.fileName,
                  content: file.body,
                  contentType:
                    format === 'pdf' ? 'application/pdf' : 'application/xml',
                };
              }),
            )
        : null,
    );
    if (tooLarge)
      // The links only open on this machine, so the customer gets a note they cannot download.
      this.logger.error(
        { documentId: doc.id },
        'NF-e e-mail: DANFE and XML too large to attach, sending links that only open on this machine',
      );
    return { links, attachments };
  }

  private publish(
    doc: NfeDocument,
    suffix: 'document.email_sent' | 'document.email_failed',
    extra: Record<string, unknown>,
  ): Promise<void> {
    const s = doc.toSnapshot();
    return this.webhooks.publish(
      {
        type: documentTypeOf(s.model),
        id: s.id,
        tenantId: s.tenantId,
        environment: s.environment,
        companyId: s.companyId,
      },
      nfeEventName(s.model, suffix),
      {
        status: s.status,
        accessKey: s.accessKey,
        number: s.number,
        series: s.series,
        externalId: s.externalId,
        ...extra,
      },
    );
  }
}
