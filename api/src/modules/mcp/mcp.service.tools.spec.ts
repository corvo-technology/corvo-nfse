import 'reflect-metadata';
import { ITenantMembershipRepository } from '../auth/domain/tenant-membership.repository';
import {
  missingMemberPermissionMessage,
  missingScopeMessage,
} from './mcp-client-policy';
import { McpServer, type ToolAnnotations } from './mcp.server';
import { TOOL_ANNOTATIONS } from './tool-annotations';
import { McpService } from './mcp.service';
import { CONFIRMATION_POLICIES } from './tools/confirmation-gate';
import { allToolsDeps } from './testing/all-tools-deps';

describe('McpService tool registration', () => {
  it('registers every tool exactly once (no duplicate names)', () => {
    const names: string[] = [];
    const spy = jest
      .spyOn(McpServer.prototype, 'registerTool')
      .mockImplementation((definition) => {
        names.push(definition.name);
      });
    const deps = allToolsDeps();
    new (McpService as unknown as new (...args: unknown[]) => McpService)(
      ...deps,
    );
    spy.mockRestore();

    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(
      expect.arrayContaining([
        'nfse_repeat',
        'nfse_email_resend',
        'nfse_review',
        'company_update',
        'accountant_package_send',
        'mei_limit_get',
        'mei_limit_set_manual_revenue',
        'service_favorite_list',
        'service_favorite_create',
        'service_favorite_create_batch',
        'service_favorite_update',
        'service_favorite_delete',
        'service_profile_list',
        'service_profile_create',
        'service_profile_update',
        'invoices_overview',
        'credits_balance',
        'nfse_get',
        'company_fiscal_status',
        'company_numbering_check',
        'cnpj_lookup',
        'nfe_validate',
        'nfe_repeat',
        'nfe_correct',
        'nfe_inutilize',
        'nfe_number_gaps',
        'nfe_marketplace_list',
        'nfe_settings_get',
        'nfe_settings_update',
      ]),
    );
  });

  it('nfse_review needs nfse:write and the nfse.invoices.issue permission', async () => {
    const tools: Record<string, (p: unknown, c: unknown) => Promise<unknown>> =
      {};
    const spy = jest
      .spyOn(McpServer.prototype, 'registerTool')
      .mockImplementation((definition, handler) => {
        tools[definition.name] = handler;
      });
    const deps: unknown[] = Array.from(
      { length: McpService.length },
      () => ({}),
    );
    const injected = Reflect.getMetadata('self:paramtypes', McpService) as {
      index: number;
      param: unknown;
    }[];
    const slot = injected.find((p) => p.param === ITenantMembershipRepository)!;
    let role = 'billing';
    deps[slot.index] = {
      findByAuthUserAndTenant: () => Promise.resolve({ role, isActive: true }),
    };
    new (McpService as unknown as new (...args: unknown[]) => McpService)(
      ...deps,
    );
    spy.mockRestore();
    const call = (scope: string) =>
      tools['nfse_review'](
        { invoice_id: 'x', action: 'retry' },
        { scope, authUserId: 'u', activeTenantId: 't' },
      );

    await expect(call('nfse:read')).rejects.toThrow(
      missingScopeMessage('nfse:write'),
    );
    await expect(call('nfse:read nfse:write')).rejects.toThrow(
      missingMemberPermissionMessage('nfse.invoices.issue'),
    );
    role = 'admin';
    // Past the checks the handler runs and fails on the empty fake dependencies, not on permission.
    await expect(call('nfse:read nfse:write')).rejects.not.toThrow(
      /permission|scope/i,
    );
  });
});

const READ_ONLY = [
  'referral_list',
  'referral_summary',
  'team_list',
  'workspace_list',
  'roadmap_list',
  'billing_usage',
  'certificate_list',
  'cnpj_lookup',
  'company_fiscal_status',
  'company_get',
  'company_list',
  'company_numbering_check',
  'credits_balance',
  'customer_list',
  'import_get',
  'import_list',
  'import_rows',
  'invoices_overview',
  'mei_limit_get',
  'nfe_marketplace_list',
  'nfe_number_gaps',
  'nfe_settings_get',
  'nfe_validate',
  'nfse_calculate',
  'nfse_download_pdf',
  'nfse_get',
  'nfse_get_download_url',
  'nfse_get_package_url',
  'nfse_list',
  'nfse_query',
  'payment_status',
  'schedule_get',
  'schedule_list',
  'schedule_runs',
  'service_favorite_list',
  'service_profile_list',
  'webhook_deliveries_list',
];

const DESTRUCTIVE = [
  'accountant_package_send',
  'certificate_replace',
  'certificate_upload',
  'credits_purchase',
  'customer_delete',
  'import_discard',
  'import_emit',
  'nfe_correct',
  'nfe_inutilize',
  'nfe_repeat',
  'nfse_cancel',
  'nfse_email_resend',
  'nfse_issue',
  'nfse_issue_batch',
  'nfse_repeat',
  'nfse_review',
  'nfse_substitute',
  'schedule_cancel',
  'schedule_resume',
  'schedule_update',
  'service_favorite_delete',
  'referral_payout_request',
  'team_invitation_cancel',
  'team_invite',
  'team_member_remove',
  'team_member_role_update',
];

describe('McpService tool annotations', () => {
  async function listed() {
    const deps = allToolsDeps();
    const service = new (
      McpService as unknown as new (...args: unknown[]) => McpService
    )(...deps);
    return service.getServer().getToolDefinitions();
  }

  it('every registered tool has the five annotations, and the map has no stale name', async () => {
    const tools = await listed();
    for (const tool of tools)
      expect(tool.annotations).toEqual({
        title: expect.any(String),
        readOnlyHint: expect.any(Boolean),
        destructiveHint: expect.any(Boolean),
        idempotentHint: expect.any(Boolean),
        openWorldHint: expect.any(Boolean),
      });
    expect(Object.keys(TOOL_ANNOTATIONS).sort()).toEqual(
      tools.map((t) => t.name).sort(),
    );
  });

  it('marks exactly the reading tools as read only, and the irreversible ones as destructive', async () => {
    const tools = await listed();
    const named = (pick: (a: ToolAnnotations) => boolean) =>
      tools
        .filter((t) => pick(t.annotations as ToolAnnotations))
        .map((t) => t.name)
        .sort();
    expect(named((a) => a.readOnlyHint)).toEqual([...READ_ONLY].sort());
    expect(named((a) => a.destructiveHint)).toEqual([...DESTRUCTIVE].sort());
    for (const tool of tools)
      if (tool.annotations?.readOnlyHint)
        expect(tool.annotations.destructiveHint).toBe(false);
  });

  it('every tool behind the confirmation offers its arguments, and no other one does', async () => {
    const tools = await listed();
    const asking = tools.filter((tool) => {
      const properties = tool.inputSchema.properties as Record<string, unknown>;
      return 'confirm' in properties || 'confirmation_token' in properties;
    });
    expect(asking.map((tool) => tool.name).sort()).toEqual(
      Object.keys(CONFIRMATION_POLICIES).sort(),
    );
    for (const tool of asking) {
      expect(tool.inputSchema.properties).toMatchObject({
        confirm: expect.anything(),
        confirmation_token: expect.anything(),
      });
      expect(tool.description).toContain('confirm: true');
      expect(tool.description).toContain('confirmation_token');
    }
  });
});

describe('McpService with the referral program off', () => {
  it('neither registers the referral tools nor mentions them', async () => {
    const deps = allToolsDeps().map((dep) =>
      dep && typeof dep === 'object' && 'rules' in dep
        ? { referrals: {}, rules: { current: () => ({ enabled: false }) } }
        : dep,
    );
    const server = new (
      McpService as unknown as new (...args: unknown[]) => McpService
    )(...deps).getServer();

    const names = (await server.getToolDefinitions()).map((tool) => tool.name);
    expect(names.filter((name) => name.startsWith('referral_'))).toEqual([]);
    expect(names).toContain('workspace_list');
  });
});
