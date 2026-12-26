import { Inject, Injectable, Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  EMAIL_PROVIDER,
  PermanentEmailError,
  type EmailProvider,
} from '@/infra/external/email/email-provider';
import { IWebhookConfigRepository } from '@/modules/webhooks-config/domain/webhook-config.repository';
import { WebhookOutboxService } from '@/modules/webhooks-config/application/webhook-outbox.service';
import type { RenderedEmail } from '@/infra/external/email/email-templates';
import { LifecycleEmailsService } from '@/modules/lifecycle-emails/lifecycle-emails.service';
import type { EmailJobData, WeeklySummaryJobRef } from './email-job.types';
import { WebhookEvent } from '@/modules/webhooks-config/domain/webhook-event';

/** Hides the address in logs: only the first letter and the domain stay (j***@gmail.com). */
export function maskEmail(to: string): string {
  const at = to.lastIndexOf('@');
  if (at < 1) return '***';
  return `${to[0]}***${to.slice(at)}`;
}

/** The provider's reason may quote an address: every one in it is masked too. */
const maskAddresses = (text: string): string =>
  text.replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, (address) =>
    maskEmail(address),
  );

const weeklySummaryRef = (
  data: EmailJobData,
): WeeklySummaryJobRef | undefined =>
  data.kind === 'notice' ? data.weeklySummary : undefined;

@Processor('email')
@Injectable()
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);

  constructor(
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider,
    private readonly outboxService: WebhookOutboxService,
    private readonly webhookConfigRepo: IWebhookConfigRepository,
    private readonly lifecycle: LifecycleEmailsService,
  ) {
    super();
  }

  async process(job: Job<EmailJobData>): Promise<void> {
    const { data } = job;

    this.logger.debug(
      `Processing email job ${data.kind} → ${maskEmail(data.to)}`,
    );

    try {
      const message: Pick<RenderedEmail, 'subject' | 'html'> &
        Partial<Pick<RenderedEmail, 'text' | 'from' | 'replyTo' | 'headers'>> =
        'email' in data ? data.email : data;
      const { subject, html, text, from, replyTo, headers } = message;

      const result = await this.provider.send({
        to: [data.to],
        subject,
        html,
        ...(text ? { text } : {}),
        ...(from ? { from } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(headers ? { headers } : {}),
      });

      this.logger.log(
        `Email ${data.kind} sent: ${result.id} → ${maskEmail(data.to)}`,
      );
    } catch (err) {
      // Per attempt; the single error line of a job is written when it fails for good.
      this.logger.warn(
        `Email ${data.kind} attempt failed for ${maskEmail(data.to)}: ${maskAddresses(err instanceof Error ? err.message : String(err))}`,
      );
      // A weekly summary the provider refused is over at once: retrying after its record is
      // freed could send it twice.
      if (err instanceof PermanentEmailError && weeklySummaryRef(data))
        throw new UnrecoverableError(err.message);
      throw err; // let BullMQ handle retries
    }
  }

  /** BullMQ reports every failed attempt; only the last one sets `finishedOn`. */
  @OnWorkerEvent('failed')
  async failed(
    job: Job<EmailJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job?.finishedOn) return;
    const { data } = job;
    const attempts = job.attemptsMade ?? 0;
    const weekly = weeklySummaryRef(data);

    this.logger.error({
      event: 'email_job_failed',
      emailId: data.emailId,
      kind: weekly?.kind ?? data.kind,
      to: maskEmail(data.to),
      reason: maskAddresses(error.message),
      attempts,
    });

    if (weekly) {
      try {
        await this.lifecycle.releaseWeeklySummary(weekly, data.to);
      } catch (releaseError) {
        this.logger.warn({
          event: 'weekly_summary_release_failed',
          tenantId: weekly.tenantId,
          error:
            releaseError instanceof Error
              ? releaseError.message
              : String(releaseError),
        });
      }
      return;
    }

    if (data.kind !== 'invoice') {
      // otp and magic-link: silent discard
      return;
    }

    // invoice: emit webhook outbox
    const invoiceData = data;
    await this.emitWebhook(
      invoiceData.tenantId,
      'email.failed',
      {
        emailId: invoiceData.emailId,
        to: invoiceData.to,
        error: `Failed after ${attempts} attempts`,
        attempts,
      },
      invoiceData.apiKeyEnvironment,
    );
  }

  private async emitWebhook(
    tenantId: string,
    eventType: string,
    data: Record<string, unknown>,
    environment: 'live' | 'test' = 'live',
  ): Promise<void> {
    try {
      const configs = await this.webhookConfigRepo.findByTenantIdAndEvent(
        tenantId,
        eventType,
        environment,
      );

      const event: WebhookEvent = {
        id: `evt_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
        type: eventType as WebhookEvent['type'],
        environment,
        createdAt: new Date().toISOString(),
        workspaceId: tenantId,
        data,
      };

      for (const config of configs) {
        if (!config.active) continue;

        await this.outboxService.enqueue({
          tenantId,
          webhookConfigId: config.id,
          eventType,
          environment,
          url: config.url,
          payload: event,
          secret: config.secret,
        });

        this.logger.log(
          `email.failed webhook enqueued to ${config.url} (env: ${environment})`,
        );
      }
      await this.outboxService.publishToPayer(event);
    } catch (e: unknown) {
      this.logger.error(
        `Failed to emit email.failed webhook: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
}
