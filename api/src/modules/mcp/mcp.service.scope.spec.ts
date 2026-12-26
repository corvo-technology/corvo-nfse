import 'reflect-metadata';
import type { AuthContext } from '../auth/auth-context';
import type { TenantPermission } from '../auth/domain/permission';
import type { TenantMembership } from '../auth/domain/tenant-membership';
import {
  missingMemberPermissionMessage,
  missingScopeMessage,
} from './mcp-client-policy';
import { ITenantMembershipRepository } from '../auth/domain/tenant-membership.repository';
import { McpServer } from './mcp.server';
import { TOOL_MEMBER_PERMISSION } from './mcp-client-policy';
import { McpService } from './mcp.service';
import { allToolsDeps } from './testing/all-tools-deps';

type Wrapper = (
  handler: (p: unknown, c: AuthContext) => Promise<unknown>,
  scope: string,
  permission: TenantPermission | readonly TenantPermission[],
) => (p: unknown, c: AuthContext) => Promise<unknown>;

function wrapperWith(membership: Partial<TenantMembership> | null): Wrapper {
  const spy = jest
    .spyOn(McpServer.prototype, 'registerTool')
    .mockImplementation();
  const deps: unknown[] = Array.from({ length: McpService.length }, () => ({}));
  // Later tasks append constructor params, so find the membership slot by its token.
  const injected = Reflect.getMetadata('self:paramtypes', McpService) as {
    index: number;
    param: unknown;
  }[];
  const slot = injected.find((p) => p.param === ITenantMembershipRepository)!;
  deps[slot.index] = {
    findByAuthUserAndTenant: () => Promise.resolve(membership),
  };
  const service = new (
    McpService as unknown as new (...args: unknown[]) => McpService
  )(...deps);
  spy.mockRestore();
  const exposed = service as unknown as { wrapWithScopeCheck: Wrapper };
  return (handler, scope, permission) =>
    exposed.wrapWithScopeCheck(handler, scope, permission);
}

function registeredTools() {
  const spy = jest
    .spyOn(McpServer.prototype, 'registerTool')
    .mockImplementation();
  const deps = allToolsDeps();
  new (McpService as unknown as new (...args: unknown[]) => McpService)(
    ...deps,
  );
  const calls = spy.mock.calls.map(
    ([tool, handler]) =>
      [tool, handler] as unknown as [
        { name: string },
        { memberPermission?: unknown },
      ],
  );
  spy.mockRestore();
  return calls;
}

const ctx = (scope: string) =>
  ({ scope, authUserId: 'user-1', activeTenantId: 'tenant-1' }) as AuthContext;
const ok = () => Promise.resolve('done');

describe('McpService.wrapWithScopeCheck', () => {
  it('tells an old connection to reconnect and check the option', async () => {
    const wrap = wrapperWith(null);
    const call = wrap(
      ok,
      'nfse:certificates',
      'nfse.invoices.view',
    )({}, ctx('nfse:read nfse:write'));
    await expect(call).rejects.toThrow(
      missingScopeMessage('nfse:certificates'),
    );
    await expect(call).rejects.not.toThrow(/Forbidden/);
  });

  it('refuses a base-scope call when the member is gone (removed and not re-invited)', async () => {
    const wrap = wrapperWith(null);
    await expect(
      wrap(
        ok,
        'nfse:read',
        'nfse.invoices.view',
      )({}, ctx('nfse:read nfse:write')),
    ).rejects.toThrow(missingMemberPermissionMessage('nfse.invoices.view'));
  });

  it('refuses NFS-e writes from a member re-invited with a lower role, even with the old write scope', async () => {
    const wrap = wrapperWith({ role: 'billing', isActive: true });
    await expect(
      wrap(
        ok,
        'nfse:write',
        'nfse.invoices.issue',
      )({}, ctx('nfse:read nfse:write')),
    ).rejects.toThrow(missingMemberPermissionMessage('nfse.invoices.issue'));
    await expect(
      wrap(
        ok,
        'nfse:write',
        'nfse.companies.manage',
      )({}, ctx('nfse:read nfse:write')),
    ).rejects.toThrow(missingMemberPermissionMessage('nfse.companies.manage'));
    // What the lower role may still do keeps working.
    await expect(
      wrap(
        ok,
        'nfse:read',
        'nfse.invoices.view',
      )({}, ctx('nfse:read nfse:write')),
    ).resolves.toBe('done');
  });

  it('accepts a list of permissions when any one of them is held', async () => {
    const wrap = wrapperWith({ role: 'developer', isActive: true });
    await expect(
      wrap(ok, 'nfse:write', [
        'nfse.certificates.manage',
        'nfse.invoices.issue',
      ])({}, ctx('nfse:write')),
    ).resolves.toBe('done');
  });

  it('lets a member with the permission through', async () => {
    const wrap = wrapperWith({ role: 'admin', isActive: true });
    await expect(
      wrap(
        ok,
        'billing:purchase',
        'billing.manage',
      )({}, ctx('nfse:read billing:purchase')),
    ).resolves.toBe('done');
  });

  it('refuses at call time when the member lost the permission', async () => {
    const wrap = wrapperWith({ role: 'developer', isActive: true });
    await expect(
      wrap(
        ok,
        'billing:purchase',
        'billing.manage',
      )({}, ctx('nfse:read billing:purchase')),
    ).rejects.toThrow(missingMemberPermissionMessage('billing.manage'));
  });

  it('refuses an inactive membership', async () => {
    const wrap = wrapperWith({ role: 'admin', isActive: false });
    await expect(
      wrap(
        ok,
        'nfse:certificates',
        'nfse.certificates.manage',
      )({}, ctx('nfse:certificates')),
    ).rejects.toThrow(
      missingMemberPermissionMessage('nfse.certificates.manage'),
    );
  });
});

describe('McpService member permissions', () => {
  it('every registered tool re-checks the live role (it has a member permission)', () => {
    const tools = registeredTools();
    expect(tools.length).toBeGreaterThan(40);
    const without = tools
      .filter(([, handler]) => !handler.memberPermission)
      .map(([tool]) => tool.name);
    expect(without).toEqual([]);
  });

  it('lists no permission for a tool that does not exist', () => {
    const names = new Set(registeredTools().map(([tool]) => tool.name));
    // The two billing tools are skipped on self-hosted instances.
    const missing = Object.keys(TOOL_MEMBER_PERMISSION).filter(
      (name) => !names.has(name),
    );
    expect(
      missing.filter(
        (name) => !['credits_purchase', 'payment_status'].includes(name),
      ),
    ).toEqual([]);
  });
});
