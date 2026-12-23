import type { Request } from 'express';
import { McpDiscoveryController } from './mcp-discovery.controller';

describe('McpDiscoveryController', () => {
  const urls = {
    mcpResource: () => 'https://api.test/mcp',
    apiOrigin: () => 'https://api.test',
  };
  const controller = new McpDiscoveryController(urls as never);
  const req = {} as Request;

  it('advertises the offered scopes in scopes_supported', () => {
    const expected = [
      'nfse:read',
      'nfse:write',
      'nfse:certificates',
      'billing:purchase',
      'workspace:read',
      'workspace:manage',
    ];
    expect(controller.protectedResource(req).scopes_supported).toEqual(
      expected,
    );
    expect(controller.authorizationServer(req).scopes_supported).toEqual(
      expected,
    );
  });

  it('advertises the referral scopes only while the program is on', () => {
    const scopes = (enabled: boolean) =>
      new McpDiscoveryController(
        urls as never,
        { get: () => ({ enabled }) } as never,
      ).authorizationServer(req).scopes_supported;
    expect(scopes(true)).toEqual(
      expect.arrayContaining(['referral:read', 'referral:write']),
    );
    expect(scopes(false)).not.toContain('referral:read');
  });
});
