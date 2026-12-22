import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import { isApplicationError } from '@/shared/errors/application-error';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { DOMAIN_ERRORS } from '@/shared/http/api-error';

/**
 * An expected refusal whose message was written for the agent. Every other plain `Error` is
 * treated as unexpected and never reaches the client.
 */
export class McpToolError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'McpToolError';
  }
}

/** Domain errors the HTTP filter does not list but whose message is also meant for the caller. */
const OTHER_DOMAIN_ERRORS = new Set([
  'ImportError',
  'PortalUnavailableError',
  'NumberingCheckUnavailableError',
  'NumberingNeedsConfirmationError',
  'NfeIbsCbsNotSupportedError',
  'NfeNumberingExhaustedError',
  'InvalidNfeTransitionError',
]);

/** The message of an expected error, or undefined when the error is unexpected. */
export function expectedErrorMessage(error: unknown): string | undefined {
  if (error instanceof McpToolError) return error.message;
  if (error instanceof HttpException)
    return error.getStatus() === Number(HttpStatus.INTERNAL_SERVER_ERROR)
      ? undefined
      : error.message;
  if (error instanceof FiscalValidationError) return error.message;
  if (isApplicationError(error))
    return error.kind === 'internal' ? undefined : error.safeMessage;
  if (
    error instanceof Error &&
    (Object.hasOwn(DOMAIN_ERRORS, error.name) ||
      OTHER_DOMAIN_ERRORS.has(error.name))
  )
    return error.message;
  return undefined;
}

const logger = new Logger('McpError');

/** Logs the detail of an unexpected error and returns the only text the client gets. */
export function reportUnexpectedError(error: unknown, source: string): string {
  const correlationId = randomUUID();
  logger.error({
    event: 'mcp_unexpected_error',
    correlationId,
    source,
    errorName: error instanceof Error ? error.name : typeof error,
    errorMessage: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
  return `Unexpected error. Nothing more can be shown here; if it happens again, contact support with the correlation id ${correlationId}.`;
}
