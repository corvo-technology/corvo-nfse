import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  closeE2eApp,
  createSeededE2eApp,
  type E2eTestApp,
} from './support/e2e-app';

jest.setTimeout(180_000);

describe('MCP administrativo desligado (e2e)', () => {
  let ctx: E2eTestApp;

  beforeAll(async () => {
    ctx = await createSeededE2eApp();
  });
  afterAll(async () => closeE2eApp(ctx));

  it.each([
    ['post', '/v1/platform-mcp'],
    ['get', '/v1/platform-mcp'],
    ['post', '/v1/platform-mcp/register'],
    ['get', '/v1/platform-mcp/authorize'],
    ['post', '/v1/platform-mcp/token'],
    ['post', '/v1/platform-mcp/revoke'],
    ['get', '/.well-known/oauth-protected-resource/v1/platform-mcp'],
    ['get', '/.well-known/oauth-authorization-server/v1/platform-mcp'],
    ['get', '/v1/platform/mcp-consent'],
    ['post', '/v1/platform/mcp-consent'],
    ['post', '/v1/platform/mcp-consent/code'],
    ['get', '/v1/platform/mcp-connections'],
    ['delete', `/v1/platform/mcp-connections/${randomUUID()}`],
  ] as const)('%s %s responde 404', async (method, path) => {
    await request(ctx.app.getHttpServer())[method](path).expect(404);
  });
});
