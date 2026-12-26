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
  /** The refusal came before anything was written or sent. */
  readonly nothingDone: boolean;

  constructor(
    message: string,
    options?: ErrorOptions & { nothingDone?: boolean },
  ) {
    super(message, options);
    this.name = 'McpToolError';
    this.nothingDone = options?.nothingDone ?? false;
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

/** Errors of `OTHER_DOMAIN_ERRORS` that can come after something was already sent outside. */
const OUTCOME_OPEN_ERRORS = new Set([
  'PortalUnavailableError',
  'NumberingCheckUnavailableError',
]);

/**
 * True only for errors that guarantee the call did nothing: input validation and the refusals of
 * the domain, which come before the write. Everything else leaves the outcome open.
 */
export function guaranteesNothingDone(error: unknown): boolean {
  if (error instanceof McpToolError)
    return error.nothingDone || guaranteesNothingDone(error.cause);
  if (error instanceof HttpException)
    return error.getStatus() < Number(HttpStatus.INTERNAL_SERVER_ERROR);
  if (error instanceof FiscalValidationError) return true;
  if (isApplicationError(error))
    return error.kind !== 'internal' && error.kind !== 'dependency';
  if (!(error instanceof Error) || OUTCOME_OPEN_ERRORS.has(error.name))
    return false;
  if (Object.hasOwn(DOMAIN_ERRORS, error.name))
    return DOMAIN_ERRORS[error.name].status < 500;
  return OTHER_DOMAIN_ERRORS.has(error.name);
}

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

/** Turns a refusal of a service into `CODE: message`, so that the agent can act on the code. */
export async function withErrorCode<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error: unknown) {
    if (!(error instanceof HttpException) || error.getStatus() >= 500)
      throw error;
    const body = error.getResponse();
    const code =
      typeof body === 'object' ? (body as { code?: unknown }).code : undefined;
    if (typeof code !== 'string') throw error;
    throw new McpToolError(`${code}: ${error.message}`, { cause: error });
  }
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
