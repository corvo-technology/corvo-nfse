import { plainToInstance, Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { CertificateService } from '@/modules/certificate/application/certificate.service';
import type { UpdateCompanyInput } from '@/modules/company/domain/company';
import {
  DpsSeriesLockedError,
  parseDpsSeries,
} from '@/modules/company/domain/dps-series';
import type { IDpsSequenceRepository } from '@/modules/invoice/domain/dps-sequence';
import { explainProxyError } from './proxy-tool-errors';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export class CompanyUpdateAddressInput {
  @IsOptional() @IsString() @MaxLength(200) street?: string;
  @IsOptional() @IsString() @MaxLength(20) number?: string;
  @IsOptional() @IsString() @MaxLength(100) complement?: string;
  @IsOptional() @IsString() @MaxLength(100) district?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(2) state?: string;
  @IsOptional() @IsString() @MaxLength(10) zip?: string;
}

export class CompanyUpdateInput {
  @IsUUID() company_id!: string;
  @IsOptional() @IsString() @MaxLength(200) trade_name?: string;
  @ValidateIf((_o, value) => value !== undefined)
  @Matches(/^\d{7}$/)
  municipality_code?: string;
  /** null removes the default. */
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @Matches(/^\d{6}$/)
  default_service_code?: string | null;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CompanyUpdateAddressInput)
  address?: CompanyUpdateAddressInput;
  /** null detaches the company from an office certificate. */
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @IsUUID()
  certificate_id?: string | null;
  @IsOptional() @IsString() dps_series?: string;
}

export const COMPANY_UPDATE_TOOL = {
  name: 'company_update',
  description:
    "Update the safe registration data of a company: trade name, address, default service code and municipality code, plus (office mode) the certificate it issues with (certificate_id: an office certificate from certificate_list, or the company's own; null detaches it from an office certificate) and the DPS series (dps_series, a number from 1 to 99999; it only changes before the company's first note in this environment, otherwise DPS_SERIES_LOCKED; the numbering of the new series starts from scratch). Send only what changes. It does NOT change the CNPJ, legal name, tax regime, rates or the certificate file (use certificate_upload), and it cannot delete the company: those stay in the dashboard or the Companies API. Changing the municipality code changes the place of service of future invoices, so confirm it with the user.",
  inputSchema: {
    type: 'object',
    properties: {
      company_id: { type: 'string', description: 'UUID (see company_list)' },
      trade_name: { type: 'string', maxLength: 200 },
      municipality_code: {
        type: 'string',
        description: 'Seven-digit IBGE municipality code.',
      },
      default_service_code: {
        type: ['string', 'null'],
        description:
          'Six-digit cTribNac service code; null removes the default.',
      },
      address: {
        type: 'object',
        properties: {
          street: { type: 'string' },
          number: { type: 'string' },
          complement: { type: 'string' },
          district: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string', description: 'UF, 2 letters' },
          zip: { type: 'string' },
        },
      },
      certificate_id: {
        type: ['string', 'null'],
        description:
          'UUID of the certificate the company issues with (see certificate_list for office certificates). null detaches the company from an office certificate.',
      },
      dps_series: {
        type: ['string', 'number'],
        description:
          'DPS series, a number from 1 to 99999. Only before the first note of the company in this environment.',
      },
    },
    required: ['company_id'],
  },
} as const;

/** What the office-mode fields need: the certificates, the DPS series and the member permission. */
export interface CompanyUpdateOfficeDeps {
  certificates: Pick<
    CertificateService,
    'assertAssignable' | 'assignToCompany'
  >;
  dpsSequences: Pick<
    IDpsSequenceRepository,
    'current' | 'changeSeriesIfUnused'
  >;
  /** Throws unless the member may see certificates (pointing a company to one needs it). */
  requireCertificateView: (ctx: AuthContext) => Promise<void>;
}

/** A whole number is accepted where the series is text ("7" or 7). */
export function seriesAsText(value: unknown): unknown {
  return typeof value === 'number' && Number.isInteger(value)
    ? String(value)
    : value;
}

export function createCompanyUpdateHandler(
  companyService: Pick<CompanyService, 'update' | 'findById'>,
  office: CompanyUpdateOfficeDeps,
) {
  return async function companyUpdateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const raw = (rawParams ?? {}) as Record<string, unknown>;
    const params = plainToInstance(CompanyUpdateInput, {
      ...raw,
      dps_series: seriesAsText(raw.dps_series),
    });
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);

    const input: UpdateCompanyInput = {};
    if (params.trade_name !== undefined) input.tradeName = params.trade_name;
    if (params.municipality_code !== undefined)
      input.municipalityCode = params.municipality_code;
    if (params.default_service_code !== undefined)
      input.defaultServiceCode = params.default_service_code;
    if (params.address !== undefined) input.address = { ...params.address };
    const touchesCertificate = params.certificate_id !== undefined;
    const touchesSeries = params.dps_series !== undefined;
    if (
      Object.keys(input).length === 0 &&
      !touchesCertificate &&
      !touchesSeries
    )
      throw new McpToolError(
        'Invalid input: send at least one of trade_name, municipality_code, default_service_code, address, certificate_id, dps_series',
      );

    const tenantId = ctx.activeTenantId;
    const environment = executionEnvironment(ctx);

    // Everything that can be refused is checked before anything is saved, except the series: it
    // is changed LAST (below), because the change is applied at once and cannot be rolled back.
    let series: string | undefined;
    try {
      if (touchesCertificate) {
        await office.requireCertificateView(ctx);
        await office.certificates.assertAssignable(
          params.company_id,
          params.certificate_id!,
          tenantId,
          environment,
        );
      }
      if (touchesSeries) series = parseDpsSeries(params.dps_series);
    } catch (error) {
      throw explainProxyError(error);
    }

    let company =
      Object.keys(input).length > 0
        ? await companyService.update(
            params.company_id,
            input,
            tenantId,
            environment,
            ctx.authUserId,
          )
        : undefined;
    if (touchesCertificate) {
      try {
        company = await office.certificates.assignToCompany(
          params.company_id,
          params.certificate_id!,
          tenantId,
          environment,
        );
      } catch (error) {
        throw explainProxyError(error);
      }
    }
    if (series !== undefined) {
      try {
        const current = await office.dpsSequences.current(
          params.company_id,
          tenantId,
          environment,
        );
        if (current.series !== series) {
          const change = await office.dpsSequences.changeSeriesIfUnused(
            params.company_id,
            tenantId,
            environment,
            series,
          );
          if (change === 'locked') throw new DpsSeriesLockedError();
        }
      } catch (error) {
        const refusal = explainProxyError(error);
        throw company
          ? new McpToolError(
              `${refusal.message} As outras alterações pedidas já foram salvas.`,
            )
          : refusal;
      }
    }
    company ??= await companyService.findById(
      params.company_id,
      tenantId,
      environment,
    );
    const snapshot = company.toSnapshot();
    return {
      id: snapshot.id,
      legal_name: snapshot.legalName,
      trade_name: snapshot.tradeName ?? null,
      tax_id: snapshot.taxId,
      municipality_code: snapshot.municipalityCode ?? null,
      default_service_code: snapshot.defaultServiceCode ?? null,
      address: {
        street: snapshot.addressStreet ?? null,
        number: snapshot.addressNumber ?? null,
        complement: snapshot.addressComplement ?? null,
        district: snapshot.addressDistrict ?? null,
        city: snapshot.addressCity ?? null,
        state: snapshot.addressState ?? null,
        zip: snapshot.addressZip ?? null,
      },
      certificate_id: snapshot.certificateId ?? null,
      dps_series: series ?? snapshot.dpsSeries ?? null,
    };
  };
}
