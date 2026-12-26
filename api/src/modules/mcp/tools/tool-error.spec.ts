import {
  BadRequestException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import type { AuthContext } from '@/modules/auth/auth-context';
import { CompanyNotFoundError } from '@/modules/company/domain/errors';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { McpServer } from '../mcp.server';
import { McpToolError } from './tool-error';

const ctx = {} as AuthContext;
const INTERNAL = 'internal-detail-that-stays-in-the-log';

async function call(error: unknown) {
  const server = new McpServer();
  server.registerTool(
    { name: 'boom', description: 'x', inputSchema: {} },
    async () => {
      // Anything can be thrown, not only an Error.
      throw error;
    },
  );
  const response = await server.handleRequest(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'boom' } },
    ctx,
  );
  return (response?.result as { content: { text: string }[] }).content[0].text;
}

describe('what a tool failure tells the client', () => {
  let log: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });
  afterEach(() => log.mockRestore());

  it.each([
    ['a tool refusal', new McpToolError('Choose a company')],
    ['an HTTP refusal', new BadRequestException('Choose a company')],
  ])('keeps the message of %s', async (_label, error) => {
    await expect(call(error)).resolves.toBe('Choose a company');
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    new CompanyNotFoundError('c1'),
    new FiscalValidationError([
      { field: 'amount', code: 'required', message: 'required' },
    ]),
  ])('keeps the message of the domain error %s', async (error) => {
    await expect(call(error)).resolves.toBe(error.message);
  });

  it.each([
    new Error(INTERNAL),
    new TypeError(INTERNAL),
    new InternalServerErrorException(INTERNAL),
    INTERNAL,
  ])('hides an unexpected error and logs it under an id', async (error) => {
    const text = await call(error);

    expect(text).not.toContain(INTERNAL);
    const id = /correlation id ([0-9a-f-]{36})/.exec(text)?.[1];
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ correlationId: id }),
    );
  });

  it('hides the detail of an internal JSON-RPC error too', async () => {
    const server = new McpServer();
    server.registerTool(
      { name: 'boom', description: 'x', inputSchema: {} },
      () => Promise.resolve({}),
      { visibleWhen: () => Promise.reject(new Error(INTERNAL)) },
    );

    const response = await server.handleRequest(
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ctx,
    );

    expect(response?.error?.code).toBe(-32603);
    expect(JSON.stringify(response)).not.toContain(INTERNAL);
    expect(JSON.stringify(response)).toContain('correlation id');
  });
});
