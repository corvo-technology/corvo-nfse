import type {
  ApproximateTaxRates,
  CompanyServiceTaxProfile,
} from '../domain/service-tax-profile';
import type { NewServiceTaxProfile } from '../domain/service-tax-profile.repository';
import type {
  CreateServiceTaxProfileDto,
  UpdateServiceTaxProfileDto,
} from './company.dto';

/** Flattens the validated DTO rates into a plain percent-string record. */
function withholdingRatesFromDto(
  rates: Record<string, string> | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(rates ?? {})) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function approximateTaxRatesFromDto(
  rates: ApproximateTaxRates | null | undefined,
): ApproximateTaxRates | null {
  if (rates === null || rates === undefined) return null;
  return {
    federal: rates.federal,
    ...(rates.state !== undefined ? { state: rates.state } : {}),
    municipal: rates.municipal,
  };
}

export function mergeServiceTaxProfile(
  existing: CompanyServiceTaxProfile,
  dto: UpdateServiceTaxProfileDto,
): NewServiceTaxProfile {
  const keep = <T>(patched: T | undefined, current: T): T =>
    patched !== undefined ? patched : current;
  return {
    name: keep(dto.name, existing.name),
    serviceCode: keep(dto.serviceCode, existing.serviceCode),
    municipalServiceCode: keep(
      dto.municipalServiceCode,
      existing.municipalServiceCode,
    ),
    nbsCode: keep(dto.nbsCode, existing.nbsCode),
    cst: keep(dto.cst, existing.cst),
    classCode: keep(dto.classCode, existing.classCode),
    operationIndicator: keep(
      dto.operationIndicator,
      existing.operationIndicator,
    ),
    operationNature: keep(dto.operationNature, existing.operationNature),
    regimeApplicability:
      dto.regimeApplicability !== undefined
        ? [...dto.regimeApplicability]
        : existing.regimeApplicability,
    incidenceMunicipalityCode: keep(
      dto.incidenceMunicipalityCode,
      existing.incidenceMunicipalityCode,
    ),
    issTaxation: keep(dto.issTaxation, existing.issTaxation),
    issRate: keep(dto.issRate, existing.issRate),
    issWithholdingDefault: keep(
      dto.issWithholdingDefault,
      existing.issWithholdingDefault,
    ),
    withholdingPolicy: keep(dto.withholdingPolicy, existing.withholdingPolicy),
    withholdingRates:
      dto.withholdingRates !== undefined
        ? withholdingRatesFromDto(dto.withholdingRates)
        : { ...existing.withholdingRates },
    pisCofinsCst: keep(dto.pisCofinsCst, existing.pisCofinsCst),
    approximateTaxRates:
      dto.approximateTaxRates !== undefined
        ? approximateTaxRatesFromDto(dto.approximateTaxRates)
        : existing.approximateTaxRates,
    effectiveFrom: keep(dto.effectiveFrom, existing.effectiveFrom),
    effectiveUntil: keep(dto.effectiveUntil, existing.effectiveUntil),
    classificationSource: keep(
      dto.classificationSource,
      existing.classificationSource,
    ),
    reviewStatus: existing.reviewStatus,
    catalogVersion: keep(dto.catalogVersion, existing.catalogVersion),
  };
}

export function serviceTaxProfileInputFromDto(
  dto: CreateServiceTaxProfileDto,
): NewServiceTaxProfile {
  return {
    name: dto.name,
    serviceCode: dto.serviceCode,
    municipalServiceCode: dto.municipalServiceCode ?? null,
    nbsCode: dto.nbsCode ?? null,
    cst: dto.cst ?? null,
    classCode: dto.classCode ?? null,
    operationIndicator: dto.operationIndicator ?? null,
    operationNature: dto.operationNature ?? 'SERVICE',
    regimeApplicability: [...(dto.regimeApplicability ?? [])],
    incidenceMunicipalityCode: dto.incidenceMunicipalityCode ?? null,
    issTaxation: dto.issTaxation ?? null,
    issRate: dto.issRate ?? null,
    issWithholdingDefault: dto.issWithholdingDefault ?? false,
    withholdingPolicy: dto.withholdingPolicy ?? 'UNKNOWN',
    withholdingRates: withholdingRatesFromDto(dto.withholdingRates),
    pisCofinsCst: dto.pisCofinsCst ?? null,
    approximateTaxRates: approximateTaxRatesFromDto(dto.approximateTaxRates),
    effectiveFrom: dto.effectiveFrom,
    effectiveUntil: dto.effectiveUntil ?? null,
    classificationSource: dto.classificationSource ?? 'manual',
    reviewStatus: 'unreviewed',
    catalogVersion: dto.catalogVersion ?? null,
  };
}
