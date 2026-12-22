import type { ValidationError } from 'class-validator';
import { McpToolError } from './tool-error';

/** Flattens nested class-validator errors into "path: message" lines an agent can act on. */
export function describeValidationErrors(
  errors: ValidationError[],
  prefix = '',
): string[] {
  return errors.flatMap((error) => {
    const path = prefix ? `${prefix}.${error.property}` : error.property;
    const own = Object.values(error.constraints ?? {}).map(
      (message) => `${path}: ${message}`,
    );
    return [...own, ...describeValidationErrors(error.children ?? [], path)];
  });
}

export function invalidInput(errors: ValidationError[]): Error {
  return new McpToolError(
    `Invalid input: ${describeValidationErrors(errors).join('; ')}`,
    { nothingDone: true },
  );
}

const snakeCase = (name: string): string =>
  name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/**
 * The REST validators name fields in camelCase (service.foreignTrade.serviceMode). MCP users send
 * foreign_trade.service_mode, so error texts that reach them are rewritten to those names.
 */
export function toMcpFieldNames(message: string): string {
  return message.replace(
    /\bservice\.foreignTrade(?:\.([A-Za-z]+))?/g,
    (_match, field?: string) =>
      field ? `foreign_trade.${snakeCase(field)}` : 'foreign_trade',
  );
}
