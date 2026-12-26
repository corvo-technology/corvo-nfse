import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  emailFrom,
  PermanentEmailError,
  type EmailProvider,
  type SendEmailInput,
  type SendEmailOutput,
} from './email-provider';

const DEFAULT_LOGIN_URL = 'https://login.microsoftonline.com';
const DEFAULT_GRAPH_URL = 'https://graph.microsoft.com';
const TIMEOUT_MS = 30_000;

type GraphRecipient = { emailAddress: { address: string; name?: string } };

/** Splits a `Name <address>` header; a bare address has no name. */
export function parseFromHeader(value: string): {
  name?: string;
  address: string;
} {
  const match = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(value);
  if (!match) return { address: value.trim() };
  const name = match[1].replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1');
  return { ...(name ? { name } : {}), address: match[2].trim() };
}

/**
 * Sends through Microsoft Graph (Exchange Online) with an app registration:
 * OAuth2 client credentials, then POST /v1.0/users/{GRAPH_SENDER}/sendMail.
 *
 * The app needs the Mail.Send application permission with admin consent; limit it
 * to the sender mailbox with an Exchange application access policy.
 *
 * The message always leaves from GRAPH_SENDER. The display name from EMAIL_FROM,
 * `fromName` or `from` is kept. When `from` names another address, that address
 * becomes the reply-to (unless one is given), because sending as another mailbox
 * would need SendAs rights.
 *
 * Graph only accepts custom headers whose name starts with `X-`; other headers
 * (such as List-Unsubscribe) are dropped. Graph has no idempotency key.
 */
export class GraphEmailProvider implements EmailProvider {
  private readonly tenantId: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly sender: string;
  private readonly from: string;
  private readonly loginUrl: string;
  private readonly graphUrl: string;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(config: ConfigService) {
    this.tenantId = config.get<string>('GRAPH_TENANT_ID', '');
    this.clientId = config.get<string>('GRAPH_CLIENT_ID', '');
    this.clientSecret = config.get<string>('GRAPH_CLIENT_SECRET', '');
    this.sender = config.get<string>('GRAPH_SENDER', '');
    const missing = Object.entries({
      GRAPH_TENANT_ID: this.tenantId,
      GRAPH_CLIENT_ID: this.clientId,
      GRAPH_CLIENT_SECRET: this.clientSecret,
      GRAPH_SENDER: this.sender,
    })
      .filter(([, value]) => !value)
      .map(([key]) => key);
    if (missing.length) {
      throw new Error(
        `Microsoft Graph email needs ${missing.join(', ')} (EMAIL_PROVIDER=graph)`,
      );
    }
    this.from = config.get<string>('EMAIL_FROM', `Corvo <${this.sender}>`);
    this.loginUrl = config
      .get<string>('GRAPH_LOGIN_URL', DEFAULT_LOGIN_URL)
      .replace(/\/$/, '');
    this.graphUrl = config
      .get<string>('GRAPH_BASE_URL', DEFAULT_GRAPH_URL)
      .replace(/\/$/, '');
  }

  async send(input: SendEmailInput): Promise<SendEmailOutput> {
    const body = JSON.stringify({
      message: this.message(input),
      saveToSentItems: false,
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.accessToken();
      let response: Response;
      try {
        response = await fetch(
          `${this.graphUrl}/v1.0/users/${encodeURIComponent(this.sender)}/sendMail`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body,
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        );
      } catch {
        throw new Error('Microsoft Graph sendMail failed (network)');
      }
      if (response.ok) {
        await response.body?.cancel();
        // Graph answers 202 with no body and no message id.
        return { id: input.idempotencyKey ?? randomUUID() };
      }
      const code = await errorCode(response);
      if (response.status === 401 && attempt === 0) {
        this.token = null;
        continue;
      }
      const message = `Microsoft Graph sendMail failed (${response.status}${code ? ` ${code}` : ''})`;
      // 400: the message itself was refused (bad address, invalid content, too large).
      if (response.status === 400 || response.status === 413) {
        throw new PermanentEmailError(message);
      }
      throw new Error(message);
    }
    throw new Error('Microsoft Graph sendMail failed (401)');
  }

  private message(input: SendEmailInput) {
    const from = parseFromHeader(emailFrom(input, this.from));
    const sameMailbox =
      from.address.toLowerCase() === this.sender.toLowerCase();
    const replyTo =
      input.replyTo ??
      (sameMailbox || !from.address ? undefined : from.address);
    const customHeaders = Object.entries(input.headers ?? {})
      .filter(([name]) => /^x-/i.test(name))
      .map(([name, value]) => ({ name, value }));
    const recipient = (address: string): GraphRecipient => ({
      emailAddress: { address },
    });

    return {
      subject: input.subject,
      body: { contentType: 'HTML', content: input.html },
      from: {
        emailAddress: {
          address: this.sender,
          ...(from.name ? { name: from.name } : {}),
        },
      },
      toRecipients: input.to.map(recipient),
      ...(replyTo ? { replyTo: [recipient(replyTo)] } : {}),
      ...(customHeaders.length
        ? { internetMessageHeaders: customHeaders }
        : {}),
      ...(input.attachments?.length
        ? {
            attachments: input.attachments.map((a) => ({
              '@odata.type': '#microsoft.graph.fileAttachment',
              name: a.filename,
              contentType: a.contentType,
              contentBytes: Buffer.isBuffer(a.content)
                ? a.content.toString('base64')
                : a.content,
            })),
          }
        : {}),
    };
  }

  /** Client credentials token, cached until 60 s before it expires. */
  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt)
      return this.token.value;
    let response: Response;
    try {
      response = await fetch(
        `${this.loginUrl}/${encodeURIComponent(this.tenantId)}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: this.clientId,
            client_secret: this.clientSecret,
            scope: `${this.graphUrl}/.default`,
            grant_type: 'client_credentials',
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
    } catch {
      throw new Error('Microsoft Graph token request failed (network)');
    }
    const payload = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!response.ok || !payload.access_token) {
      // Only the Entra ID error code: the body may echo request details.
      throw new Error(
        `Microsoft Graph token request failed (${response.status}${payload.error ? ` ${payload.error}` : ''})`,
      );
    }
    const lifetime = Math.max(0, (Number(payload.expires_in) || 3600) - 60);
    this.token = {
      value: payload.access_token,
      expiresAt: Date.now() + lifetime * 1000,
    };
    return payload.access_token;
  }
}

/** The Graph error code (e.g. ErrorInvalidRecipients), never the message text. */
async function errorCode(response: Response): Promise<string | undefined> {
  const payload = (await response.json().catch(() => ({}))) as {
    error?: { code?: unknown };
  };
  const code = payload.error?.code;
  return typeof code === 'string' && /^[\w.]{1,80}$/.test(code)
    ? code
    : undefined;
}
