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

  it('workspace_settings_update needs the nfse:certificates scope and settings.manage, checked live', async () => {
    const noScope = await call(
      service('admin'),
      'workspace_settings_update',
      'nfse:read nfse:write',
      { proxy_mode: true },
    );
    expect(text(noScope)).toBe(missingScopeMessage('nfse:certificates'));

    const refused = await call(
      service('developer'),
      'workspace_settings_update',
      'nfse:read nfse:certificates',
      { proxy_mode: true },
    );
    expect(text(refused)).toBe(
      missingMemberPermissionMessage('settings.manage'),
    );

    // An admin gets past the permission and reaches the input check of the tool.
    const admin = await call(
      service('admin'),
      'workspace_settings_update',
      'nfse:read nfse:certificates',
      {},
    );
    expect(text(admin)).toMatch(
      /at least one of proxy_mode, default_dps_series/,
    );
  });

  it('certificate_id on company_create, company_update and company_create_batch needs the nfse:certificates scope', async () => {
    const CERT = '33333333-3333-4333-8333-333333333333';
    const COMPANY = '09947127-2702-4f6d-9da8-cb463608d812';
    const cases: Array<[string, Record<string, unknown>]> = [
      [
        'company_create',
        {
          legal_name: 'X Ltda',
          tax_id: '11222333000181',
          tax_regime: 'mei',
          municipality_code: '3550308',
          certificate_id: CERT,
        },
      ],
      ['company_update', { company_id: COMPANY, certificate_id: CERT }],
      [
        'company_create_batch',
        { items: [{ cnpj: '11222333000181' }], certificate_id: CERT },
      ],
    ];
    const rateLimited = service('admin');
    for (const [name, args] of cases) {
      const response = await call(
        rateLimited,
        name,
        'nfse:read nfse:write',
        args,
      );
      expect(text(response)).toBe(missingScopeMessage('nfse:certificates'));
    }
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
