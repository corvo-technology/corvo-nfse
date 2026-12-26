import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { CompanyServiceTaxProfileService } from '@/modules/company/application/company-service-tax-profile.service';
import type { CompanyServiceTaxProfile } from '@/modules/company/domain/service-tax-profile';
import {
  mergeServiceTaxProfile,
  serviceTaxProfileInputFromDto,
} from '@/modules/company/http/service-tax-profile-input';
import type { CreateServiceTaxProfileDto } from '@/modules/company/http/company.dto';
import { todayInEstablishmentTimezone } from '@/shared/dates/date-time';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

type Companies = Pick<CompanyService, 'findById'>;
type Profiles = Pick<
  CompanyServiceTaxProfileService,
  'list' | 'upsert' | 'findById'
>;

const nullable = (_o: unknown, value: unknown) =>
  value !== undefined && value !== null;

export class ServiceProfileListInput {
  @IsUUID() company_id!: string;
  @IsOptional() @IsDateString() date?: string;
}

/** Fields shared by create and update; on update every one is optional. */
class ServiceProfileFields {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @Matches(/^\d{6}$/) service_code?: string;
  @ValidateIf(nullable) @IsString() @MaxLength(20) municipal_service_code?:
    string | null;
  @ValidateIf(nullable) @IsString() @MaxLength(9) nbs_code?: string | null;
  @ValidateIf(nullable) @IsString() @MaxLength(3) cst?: string | null;
  @ValidateIf(nullable) @IsString() @MaxLength(6) class_code?: string | null;
  @ValidateIf(nullable) @IsString() @MaxLength(6) operation_indicator?:
    string | null;
  @ValidateIf(nullable) @Matches(/^\d{7}$/) incidence_municipality_code?:
    string | null;
  @ValidateIf(nullable) @IsIn(['NORMAL', 'FIXED', 'EXEMPT']) iss_taxation?:
    string | null;
  @ValidateIf(nullable) @IsString() @MaxLength(10) iss_rate?: string | null;
  @IsOptional() @IsBoolean() iss_withholding_default?: boolean;
  @IsOptional()
  @IsIn(['UNKNOWN', 'NONE_CONFIRMED', 'CONFIGURED'])
  withholding_policy?: string;
  @IsOptional() @IsObject() withholding_rates?: Record<string, string>;
  @ValidateIf(nullable) @IsString() @MaxLength(2) pis_cofins_cst?:
    string | null;
  @ValidateIf(nullable) @IsObject() approximate_tax_rates?: Record<
    string,
    string
  > | null;
  @IsOptional() @IsDateString() effective_from?: string;
  @ValidateIf(nullable) @IsDateString() effective_until?: string | null;
}

export class ServiceProfileCreateInput extends ServiceProfileFields {
  @IsUUID() company_id!: string;
}

export class ServiceProfileUpdateInput extends ServiceProfileFields {
  @IsUUID() company_id!: string;
  @IsUUID() profile_id!: string;
}

const COMPANY_ID = {
  type: 'string',
  description: 'UUID of the company (see company_list)',
} as const;

const FIELD_PROPERTIES = {
  name: { type: 'string', maxLength: 120 },
  service_code: {
    type: 'string',
    description: 'National service code (cTribNac), 6 digits',
  },
  municipal_service_code: { type: ['string', 'null'] },
  nbs_code: { type: ['string', 'null'], description: 'NBS, 9 digits' },
  cst: { type: ['string', 'null'], description: 'IBS/CBS CST, 3 digits' },
  class_code: {
    type: ['string', 'null'],
    description: 'cClassTrib, 6 digits',
  },
  operation_indicator: {
    type: ['string', 'null'],
    description: 'cIndOp, 6 digits',
  },
  incidence_municipality_code: {
    type: ['string', 'null'],
    description: 'IBGE municipality of ISS incidence, 7 digits',
  },
  iss_taxation: {
    type: ['string', 'null'],
    enum: ['NORMAL', 'FIXED', 'EXEMPT', null],
  },
  iss_rate: { type: ['string', 'null'], description: 'Percent, e.g. "3.00"' },
  iss_withholding_default: { type: 'boolean' },
  withholding_policy: {
    type: 'string',
    enum: ['UNKNOWN', 'NONE_CONFIRMED', 'CONFIGURED'],
  },
  withholding_rates: {
    type: 'object',
    description: 'Percent strings keyed irrf, pis, cofins, csll, inss',
  },
  pis_cofins_cst: {
    type: ['string', 'null'],
    description: 'PIS/Cofins CST without tax base: 04, 06, 07, 08, 09, 49, 99',
  },
  approximate_tax_rates: {
    type: ['object', 'null'],
    description:
      'Approximate tax load (Lei 12.741/2012), percent strings keyed federal, state, municipal',
  },
  effective_from: { type: 'string', description: 'YYYY-MM-DD' },
  effective_until: { type: ['string', 'null'], description: 'YYYY-MM-DD' },
} as const;

export const SERVICE_PROFILE_LIST_TOOL = {
  name: 'service_profile_list',
  description:
    'List the service tax profiles of a company that are effective on a date (default today): id, service code, NBS, CST, cClassTrib, cIndOp, ISS settings, validity and review status.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      date: { type: 'string', description: 'YYYY-MM-DD, default today' },
    },
    required: ['company_id'],
  },
} as const;

export const SERVICE_PROFILE_CREATE_TOOL = {
  name: 'service_profile_create',
  description:
    'Create a service tax profile for a company. CST, cClassTrib and cIndOp must be filled together or all left empty; otherwise it is refused with a 422 validation error naming the missing field. The profile is saved unreviewed.',
  inputSchema: {
    type: 'object',
    properties: { company_id: COMPANY_ID, ...FIELD_PROPERTIES },
    required: ['company_id', 'name', 'service_code', 'effective_from'],
  },
} as const;

export const SERVICE_PROFILE_UPDATE_TOOL = {
  name: 'service_profile_update',
  description:
    'Change a service tax profile. Send only what changes. The same rule applies: CST, cClassTrib and cIndOp together or all empty (422 otherwise). An approved profile cannot be changed while keeping the same effective_from (409 IMMUTABLE_APPROVED_PROFILE): create a new profile with a later effective_from.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      profile_id: {
        type: 'string',
        description: 'UUID (see service_profile_list)',
      },
      ...FIELD_PROPERTIES,
    },
    required: ['company_id', 'profile_id'],
  },
} as const;

function view(profile: CompanyServiceTaxProfile) {
  return {
    id: profile.id,
    company_id: profile.companyId,
    name: profile.name,
    service_code: profile.serviceCode,
    municipal_service_code: profile.municipalServiceCode,
    nbs_code: profile.nbsCode,
    cst: profile.cst,
    class_code: profile.classCode,
    operation_indicator: profile.operationIndicator,
    incidence_municipality_code: profile.incidenceMunicipalityCode,
    iss_taxation: profile.issTaxation,
    iss_rate: profile.issRate,
    iss_withholding_default: profile.issWithholdingDefault,
    withholding_policy: profile.withholdingPolicy,
    withholding_rates: profile.withholdingRates,
    pis_cofins_cst: profile.pisCofinsCst ?? null,
    approximate_tax_rates: profile.approximateTaxRates ?? null,
    effective_from: profile.effectiveFrom,
    effective_until: profile.effectiveUntil,
    review_status: profile.reviewStatus,
  };
}

/** The same fields the REST DTOs carry, in camelCase; only what was sent. */
function dtoFields(input: ServiceProfileFields): Record<string, unknown> {
  const map: Record<string, keyof ServiceProfileFields> = {
    name: 'name',
    serviceCode: 'service_code',
    municipalServiceCode: 'municipal_service_code',
    nbsCode: 'nbs_code',
    cst: 'cst',
    classCode: 'class_code',
    operationIndicator: 'operation_indicator',
    incidenceMunicipalityCode: 'incidence_municipality_code',
    issTaxation: 'iss_taxation',
    issRate: 'iss_rate',
    issWithholdingDefault: 'iss_withholding_default',
    withholdingPolicy: 'withholding_policy',
    withholdingRates: 'withholding_rates',
    pisCofinsCst: 'pis_cofins_cst',
    approximateTaxRates: 'approximate_tax_rates',
    effectiveFrom: 'effective_from',
    effectiveUntil: 'effective_until',
  };
  const dto: Record<string, unknown> = {};
  for (const [key, source] of Object.entries(map))
    if (input[source] !== undefined) dto[key] = input[source];
  return dto;
}

async function scope(
  companies: Companies,
  companyId: string,
  ctx: AuthContext,
): Promise<string> {
  await companies.findById(
    companyId,
    ctx.activeTenantId,
    executionEnvironment(ctx),
  );
  return ctx.activeTenantId;
}

export function createServiceProfileListHandler(
  profiles: Pick<Profiles, 'list'>,
  companies: Companies,
) {
  return async function serviceProfileListHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceProfileListInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, params.company_id, ctx);
    const list = await profiles.list(
      params.company_id,
      tenantId,
      params.date ?? todayInEstablishmentTimezone(),
    );
    return { profiles: list.map(view) };
  };
}

export function createServiceProfileCreateHandler(
  profiles: Pick<Profiles, 'upsert'>,
  companies: Companies,
) {
  return async function serviceProfileCreateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceProfileCreateInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const missing = ['name', 'service_code', 'effective_from'].filter(
      (field) => params[field as keyof ServiceProfileFields] === undefined,
    );
    if (missing.length > 0)
      throw new McpToolError(`Invalid input: ${missing.join(', ')} required`);
    const tenantId = await scope(companies, params.company_id, ctx);
    const saved = await profiles.upsert(
      params.company_id,
      tenantId,
      null,
      serviceTaxProfileInputFromDto(
        dtoFields(params) as unknown as CreateServiceTaxProfileDto,
      ),
    );
    return view(saved);
  };
}

export function createServiceProfileUpdateHandler(
  profiles: Pick<Profiles, 'upsert' | 'findById'>,
  companies: Companies,
) {
  return async function serviceProfileUpdateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceProfileUpdateInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, params.company_id, ctx);
    const existing = await profiles.findById(
      params.profile_id,
      params.company_id,
      tenantId,
    );
    if (!existing) throw new McpToolError('Service tax profile not found');
    const saved = await profiles.upsert(
      params.company_id,
      tenantId,
      params.profile_id,
      mergeServiceTaxProfile(existing, dtoFields(params)),
    );
    return view(saved);
  };
}
