import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import {
  emailFrom,
  PermanentEmailError,
  type EmailProvider,
  type SendEmailInput,
  type SendEmailOutput,
} from './email-provider';
import { parseSmtpUrl } from './smtp-url.cjs';

export class SmtpEmailProvider implements EmailProvider {
  private readonly transport: Transporter<
    SMTPTransport.SentMessageInfo,
    SMTPTransport.Options
  >;
  private readonly from: string;

  /** `overrides` builds a second transport (e.g. NFSE_SMTP_URL) beside the default one. */
  constructor(
    config: ConfigService,
    overrides: { url?: string; from?: string; label?: string } = {},
  ) {
    const label = overrides.label ?? 'SMTP_URL';
    const settings = parseSmtpUrl(
      overrides.url ?? config.get<string>('SMTP_URL', ''),
    );
    if (!settings) throw new Error(`A valid ${label} is required for SMTP`);

    const options: SMTPTransport.Options = {
      ...settings,
      requireTLS: !settings.secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    };
    this.transport = createTransport(options);
    this.from =
      overrides.from ??
      config.get<string>('EMAIL_FROM', 'Corvo <noreply@corvo.tech>');
  }

  async send(input: SendEmailInput): Promise<SendEmailOutput> {
    try {
      const result = await this.transport.sendMail({
        from: emailFrom(input, this.from),
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
        replyTo: input.replyTo,
        headers: input.headers,
        attachments: input.attachments?.map((attachment) => ({
          ...attachment,
          content:
            typeof attachment.content === 'string'
              ? Buffer.from(attachment.content, 'base64')
              : attachment.content,
        })),
      });
      return { id: result.messageId };
    } catch (error) {
      const { responseCode, command } = (error ?? {}) as {
        responseCode?: number;
        command?: string;
      };
      if (
        responseCode &&
        responseCode >= 500 &&
        ['RCPT TO', 'DATA'].includes(command ?? '')
      ) {
        throw new PermanentEmailError(
          'SMTP rejected the message (' + responseCode + ')',
        );
      }
      throw new Error(
        responseCode
          ? 'SMTP delivery failed (' + responseCode + ')'
          : 'SMTP delivery failed',
      );
    }
  }
}
