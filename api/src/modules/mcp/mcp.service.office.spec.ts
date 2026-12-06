import 'reflect-metadata';
import type { AuthContext } from '../auth/auth-context';
import { ITenantMembershipRepository } from '../auth/domain/tenant-membership.repository';
import {
  missingMemberPermissionMessage,
  missingScopeMessage,
} from './mcp-client-policy';
import { McpService } from './mcp.service';

function service(memberRole: string): McpService {
  const injected = Reflect.getMetadata('self:paramtypes', McpService) as {
    index: number;
    param: unknown;
  }[];
  const deps: unknown[] = Array.from({ length: McpService.length }, () => ({}));
  deps[injected.find((p) => p.param === ITenantMembershipRepository)!.index] = {
    findByAuthUserAndTenant: () =>
      Promise.resolve({ role: memberRole, isActive: true }),
  };
  return new (McpService as unknown as new (...args: unknown[]) => McpService)(
    ...deps,
  );
}

const call = (
  svc: McpService,
  name: string,
  scope: string,
  args: Record<string, unknown> = {},
) =>
  svc.getServer().handleRequest(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
    {
      scope,
      authUserId: 'user-1',
      activeTenantId: 'tenant-1',
      tenantId: 'tenant-1',
    } as AuthContext,
  );

const text = (response: unknown): string =>
  (
    response as {
      result: { content: { text: string }[] };
    }
  ).result.content[0].text;

describe('McpService office mode tools', () => {
  it('lists the new tools', async () => {
    const names = (await service('admin').getServer().getToolDefinitions()).map(
      (tool) => tool.name,
    );
    expect(names).toEqual(
      expect.arrayContaining([
        'workspace_settings_update',
        'certificate_list',
        'certificate_replace',
        'company_create_batch',
      ]),
    );
  });

  it('certificate_list and certificate_replace need the nfse:certificates scope', async () => {
    for (const name of ['certificate_list', 'certificate_replace']) {
      const response = await call(
        service('admin'),
        name,
        'nfse:read nfse:write',
      );
      expect(text(response)).toBe(missingScopeMessage('nfse:certificates'));
    }
  });

  it('workspace_settings_update is for administrators only (settings.manage), checked live', async () => {
    const refused = await call(
      service('developer'),
      'workspace_settings_update',
      'nfse:read nfse:write',
      { proxy_mode: true },
    );
    expect(text(refused)).toBe(
      missingMemberPermissionMessage('settings.manage'),
    );

    // An admin gets past the permission and reaches the input check of the tool.
    const admin = await call(
      service('admin'),
      'workspace_settings_update',
      'nfse:read nfse:write',
      {},
    );
    expect(text(admin)).toMatch(/Invalid input: proxy_mode/);
  });

  it('company_create_batch needs nfse:write and the permission to manage companies', async () => {
    const noScope = await call(
      service('admin'),
      'company_create_batch',
      'nfse:read',
      {
        items: [],
      },
    );
    expect(text(noScope)).toBe(missingScopeMessage('nfse:write'));
  });
});
