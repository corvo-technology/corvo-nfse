import type { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { HttpStatusError } from 'open-nfse';
import { sanitizeResponseBody } from '@/infra/observability/response-body-sanitizer';
import {
  ACCESS_DENIED_CONTEXT,
  type AccessDeniedDiagnostic,
} from '@/infra/observability/sentry-config';

export const SEFIN_ACCESS_DENIED_MESSAGE =
  'Acesso negado pela Sefin (HTTP 403). A causa não foi informada pelo Emissor Nacional.';
export const ADN_ACCESS_DENIED_MESSAGE =
  'Acesso negado pelo ADN (HTTP 403). A causa não foi informada pelo governo.';

export type GovHost = 'sefin' | 'adn';
export type GovEnvironment = 'restricted' | 'production';

const HOSTNAME: Record<GovHost, Record<GovEnvironment, string>> = {
  sefin: {
    restricted: 'sefin.producaorestrita.nfse.gov.br',
    production: 'sefin.nfse.gov.br',
  },
  adn: {
    restricted: 'adn.producaorestrita.nfse.gov.br',
    production: 'adn.nfse.gov.br',
  },
};

/** An error is diagnosed once, however many layers it crosses on its way up. */
const diagnosed = new WeakSet<object>();

export function isAccessDenied(error: unknown): error is HttpStatusError {
  return error instanceof HttpStatusError && error.status === 403;
}

/** Same instance, same class, status, body and headers: only the text the user reads changes. */
function rewriteMessage(error: Error, message: string): void {
  const previous = error.message;
  if (previous === message) return;
  error.message = message;
  if (previous && typeof error.stack === 'string') {
    const at = error.stack.indexOf(previous);
    const firstLineEnd = error.stack.indexOf('\n');
    if (at !== -1 && (firstLineEnd === -1 || at < firstLineEnd))
      error.stack = error.stack.replace(previous, () => message);
  }
}

/**
 * HTTP 403 from the government: records status, host and the sanitized response body (log and
 * Sentry), and replaces the library's guess ("the CNPJ may not be enabled...") with a message that
 * claims nothing. Never throws and never changes the fiscal flow: callers re-send the same error.
 */
export function recordAccessDenied(
  logger: Logger,
  host: GovHost,
  environment: GovEnvironment,
  error: unknown,
): void {
  try {
    if (!isAccessDenied(error) || diagnosed.has(error)) return;
    diagnosed.add(error);

    let body: unknown;
    try {
      body = error.body;
    } catch {
      body = undefined;
    }
    const { text, truncated } = sanitizeResponseBody(body);
    const diagnostic: AccessDeniedDiagnostic = {
      event: host === 'sefin' ? 'sefin_access_denied' : 'adn_access_denied',
      status: 403,
      host: HOSTNAME[host][environment],
      sefinEnvironment: environment,
      responseBody: text,
      truncated,
    };

    try {
      rewriteMessage(
        error,
        host === 'sefin'
          ? SEFIN_ACCESS_DENIED_MESSAGE
          : ADN_ACCESS_DENIED_MESSAGE,
      );
    } catch {
      // A frozen error keeps its text; the diagnosis below still goes out.
    }
    try {
      logger.warn(
        { ...diagnostic },
        `${host === 'sefin' ? 'Sefin' : 'ADN'} answered HTTP 403`,
      );
    } catch {
      // Logging must not hide the fiscal error.
    }
    try {
      Sentry.withIsolationScope((scope) => {
        scope.clearBreadcrumbs();
        scope.setLevel('warning');
        scope.setFingerprint([diagnostic.event, diagnostic.host]);
        scope.setContext(ACCESS_DENIED_CONTEXT, { ...diagnostic });
        Sentry.captureMessage(
          `${diagnostic.event}: HTTP 403 from ${diagnostic.host}`,
          'warning',
        );
      });
    } catch {
      // Neither may Sentry.
    }
  } catch {
    // Diagnosis is best effort.
  }
}
