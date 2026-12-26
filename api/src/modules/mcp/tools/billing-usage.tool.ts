import type { AuthContext } from '@/modules/auth/auth-context';
import type { QuotaService } from '@/modules/plans/application/quota.service';

export const BILLING_USAGE_TOOL = {
  name: 'billing_usage',
  description:
    'Get the current plan quota and whether the workspace can emit another NFS-e. activeCompanies counts only the companies in the live (production) environment that were not deleted: companies of the test (homologação) environment are not counted, ready or not. maxActiveCompanies is the live-company limit of the plan (999999 is no limit; a workspace with only avulso credits is on the free plan, 1). Both are informative: they do not block an emission, which depends on canEmit and its reason.',
  inputSchema: { type: 'object', properties: {} },
} as const;

export function createBillingUsageHandler(quotaService: QuotaService) {
  return async function billingUsageHandler(
    _params: unknown,
    ctx: AuthContext,
  ) {
    return quotaService.getStatus(ctx.tenantId);
  };
}
