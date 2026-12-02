import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type {
  MeiLimitService,
  MeiLimitView,
} from '@/modules/mei-limit/application/mei-limit.service';
import { invalidInput } from './tool-input-errors';

class CompanyRef {
  @ValidateIf((o: CompanyRef) => !o.tax_id)
  @IsUUID()
  company_id?: string;

  @ValidateIf((o: CompanyRef) => !o.company_id)
  @IsString()
  tax_id?: string;
}

export class MeiLimitGetInput extends CompanyRef {
  @IsOptional() @IsInt() @Min(2000) @Max(2100) year?: number;
}

export class MeiManualRevenueInput extends CompanyRef {
  @IsInt() @Min(2000) @Max(2100) year!: number;
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000_000)
  amount!: number;
}

const COMPANY_PROPERTIES = {
  company_id: {
    type: 'string',
    description: 'UUID of the company. Use this or tax_id.',
  },
  tax_id: {
    type: 'string',
    description: 'CNPJ of the company (punctuation optional).',
  },
} as const;

export const MEI_LIMIT_GET_TOOL = {
  name: 'mei_limit_get',
  description:
    'How much of the yearly MEI revenue limit (live notes only; the test environment is not counted) (R$ 81.000, proportional in the year the company opened) a company already used. Only for a company whose fiscal profile is MEI: any other returns applicable: false. Returns the limit, the tolerance limit (20% above), revenue { total, corvo, portal, manual } (notes issued by Corvo, NFS-e issued elsewhere read from the national portal, and the value typed as billed outside Corvo), remaining, percentUsed and status (ok, near from 80%, exceeded above 100%, tolerance_exceeded above 120%). Up to 120% the MEI pays tax on the excess and becomes ME next year; above it the exclusion is retroactive to January. NF-e and NFC-e issued outside Corvo only count if set with mei_limit_set_manual_revenue. nfse_calculate, nfse_issue and nfe_validate already return a MEI_LIMIT_EXCEEDED or MEI_LIMIT_TOLERANCE_EXCEEDED warning when a note would pass the limit in the live environment; they never block the note.',
  inputSchema: {
    type: 'object',
    properties: {
      ...COMPANY_PROPERTIES,
      year: {
        type: 'integer',
        description:
          'Calendar year (America/Sao_Paulo). Defaults to this year.',
      },
    },
    required: [],
  },
} as const;

export const MEI_LIMIT_SET_MANUAL_REVENUE_TOOL = {
  name: 'mei_limit_set_manual_revenue',
  description:
    'Set the value a MEI company billed outside Corvo in a year (sales without a note, NF-e of other systems). It replaces the previous value (0 clears it), counts toward the yearly MEI limit and returns the updated limit like mei_limit_get.',
  inputSchema: {
    type: 'object',
    properties: {
      ...COMPANY_PROPERTIES,
      year: { type: 'integer', description: 'Calendar year.' },
      amount: {
        type: 'number',
        description: 'Reais billed outside Corvo in that year, 2 decimals.',
      },
    },
    required: ['year', 'amount'],
  },
} as const;

async function resolveCompany(
  companies: Pick<CompanyService, 'findById' | 'findByTaxId'>,
  params: CompanyRef,
  ctx: AuthContext,
): Promise<string> {
  const environment = executionEnvironment(ctx);
  const company = params.company_id
    ? await companies.findById(
        params.company_id,
        ctx.activeTenantId,
        environment,
      )
    : await companies.findByTaxId(
        params.tax_id as string,
        ctx.activeTenantId,
        environment,
      );
  return company.id;
}

export function createMeiLimitGetHandler(
  companies: Pick<CompanyService, 'findById' | 'findByTaxId'>,
  limits: Pick<MeiLimitService, 'status'>,
) {
  return async function meiLimitGetHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<MeiLimitView> {
    const params = plainToInstance(
      MeiLimitGetInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    return limits.status(
      ctx.activeTenantId,
      executionEnvironment(ctx),
      await resolveCompany(companies, params, ctx),
      params.year,
    );
  };
}

export function createMeiManualRevenueHandler(
  companies: Pick<CompanyService, 'findById' | 'findByTaxId'>,
  limits: Pick<MeiLimitService, 'setManualRevenue'>,
) {
  return async function meiManualRevenueHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<MeiLimitView> {
    const params = plainToInstance(
      MeiManualRevenueInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    return limits.setManualRevenue(
      ctx.activeTenantId,
      executionEnvironment(ctx),
      await resolveCompany(companies, params, ctx),
      params.year,
      params.amount,
    );
  };
}
