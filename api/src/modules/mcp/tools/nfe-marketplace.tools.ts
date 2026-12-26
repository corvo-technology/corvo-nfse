import { plainToInstance } from 'class-transformer';
import { IsUUID, validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { NfeMarketplacesService } from '@/modules/nfe-marketplaces/application/nfe-marketplaces.service';
import type { NfeMarketplace } from '@/modules/nfe-marketplaces/domain/nfe-marketplace';
import { invalidInput } from './tool-input-errors';

type Companies = Pick<CompanyService, 'findById'>;

export class NfeMarketplaceListInput {
  @IsUUID() company_id!: string;
}

export const NFE_MARKETPLACE_LIST_TOOL = {
  name: 'nfe_marketplace_list',
  description:
    'List the marketplaces saved for a company (id, name, cnpj, store_id, created_at). For a sale made on a marketplace, `name` tells which platform it is, and `cnpj` + `store_id` go in `intermediary {cnpj, id}` of nfe_validate and nfse_issue (type "nfe"). An empty list means the person has not saved any: they add the marketplace in the dashboard, on the company page.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: {
        type: 'string',
        description: 'UUID of the company (see company_list)',
      },
    },
    required: ['company_id'],
  },
} as const;

function view(marketplace: NfeMarketplace) {
  return {
    id: marketplace.id,
    name: marketplace.name,
    cnpj: marketplace.cnpj,
    store_id: marketplace.storeId,
    created_at: marketplace.createdAt,
  };
}

export function createNfeMarketplaceListHandler(
  marketplaces: Pick<NfeMarketplacesService, 'list'>,
  companies: Companies,
) {
  return async function nfeMarketplaceListHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      NfeMarketplaceListInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    // The company must belong to the caller's workspace and environment.
    await companies.findById(
      params.company_id,
      ctx.activeTenantId,
      executionEnvironment(ctx),
    );
    const list = await marketplaces.list(params.company_id, ctx.activeTenantId);
    return list.map(view);
  };
}
