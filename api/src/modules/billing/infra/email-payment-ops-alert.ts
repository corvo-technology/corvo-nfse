import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  details,
  emailLayout,
  paragraph,
} from '@/infra/external/email/email-templates';
import { EmailService } from '@/modules/email/application/email.service';
import { opsAlertEmails } from '@/modules/portal-reachability/portal-reachability.monitor';
import {
  PaymentOpsAlert,
  type PaymentOpsAlertInput,
} from '../domain/payment-ops-alert';

/** E-mails the people in OPS_ALERT_EMAILS, the same list the other platform alerts use. */
@Injectable()
export class EmailPaymentOpsAlert extends PaymentOpsAlert {
  private readonly logger = new Logger(EmailPaymentOpsAlert.name);

  constructor(
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async notify(alert: PaymentOpsAlertInput): Promise<void> {
    // The log line is the record even when nobody is configured to be e-mailed.
    this.logger.warn({ event: 'payment_ops_alert', ...alert });
    const recipients = opsAlertEmails(
      this.config.get<string>('OPS_ALERT_EMAILS'),
    );
    if (recipients.length === 0) return;
    const rendered = emailLayout(`[Corvo] ${alert.title}`, [
      paragraph(alert.explanation),
      details(alert.rows),
    ]);
    for (const to of recipients) {
      try {
        await this.email.enqueueNotice(to, rendered);
      } catch (error: unknown) {
        this.logger.error(
          { err: error, title: alert.title },
          'Could not queue the payment alert e-mail',
        );
      }
    }
  }
}
