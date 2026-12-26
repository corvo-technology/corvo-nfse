import { formatFromHeader } from './email-templates';

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
/** Second SMTP transport only for NFS-e e-mails; provided only when NFSE_SMTP_URL is set. */
export const NFSE_EMAIL_PROVIDER = Symbol('NFSE_EMAIL_PROVIDER');

export type SendEmailInput = {
  to: string[];
  subject: string;
  html: string;
  text?: string;
  attachments?: Array<{
    filename: string;
    /** A buffer or a base64-encoded string. */
    content: Buffer | string;
    contentType: string;
  }>;
  idempotencyKey?: string;
  /** Sender name shown to the reader (the issuing company); the address stays Corvo's. */
  fromName?: string;
  /** Where the reader's reply goes. */
  replyTo?: string;
  /** A whole From header (`Name <address>`), for a sender other than EMAIL_FROM. Wins over `fromName`. */
  from?: string;
  /** Extra message headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
};

export type SendEmailOutput = {
  id: string;
};

/** The provider refused the message itself (bad address, invalid content): sending it again cannot work. */
export class PermanentEmailError extends Error {}

export interface EmailProvider {
  send(input: SendEmailInput): Promise<SendEmailOutput>;
}

export function emailFrom(
  input: SendEmailInput,
  configuredFrom: string,
): string {
  const address =
    /<([^<>]+)>\s*$/.exec(configuredFrom)?.[1] ?? configuredFrom.trim();
  return (
    input.from ??
    (input.fromName
      ? formatFromHeader(input.fromName, address)
      : configuredFrom)
  );
}
