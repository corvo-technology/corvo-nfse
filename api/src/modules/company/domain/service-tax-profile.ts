import type { ProfileReviewStatus, TaxRegimeKind } from './fiscal-profile';

export type OperationNature = 'SERVICE' | 'GOODS' | 'MIXED' | 'PARTNER_SALON';
export type IssTaxation = 'NORMAL' | 'FIXED' | 'EXEMPT';
export type WithholdingPolicy = 'UNKNOWN' | 'NONE_CONFIRMED' | 'CONFIGURED';

/** Percent strings, e.g. "1.5". */
export interface WithholdingRates {
  irrf?: string;
  pis?: string;
  cofins?: string;
  csll?: string;
  inss?: string;
}

/** Approximate tax load of the service (Lei 12.741/2012, e.g. IBPT), percent strings. */
export interface ApproximateTaxRates {
  federal: string;
  state?: string;
  municipal: string;
}

export interface CompanyServiceTaxProfile {
  id: string;
  tenantId: string;
  companyId: string;
  name: string;
  serviceCode: string;
  municipalServiceCode: string | null;
  nbsCode: string | null;
  cst: string | null;
  classCode: string | null;
  operationIndicator: string | null;
  operationNature: OperationNature;
  regimeApplicability: TaxRegimeKind[];
  incidenceMunicipalityCode: string | null;
  issTaxation: IssTaxation | null;
  issRate: string | null;
  issWithholdingDefault: boolean;
  withholdingPolicy: WithholdingPolicy;
  withholdingRates: WithholdingRates;
  /** PIS/Cofins CST sent in the DPS with zeroed amounts; only codes without a tax base. */
  pisCofinsCst?: string | null;
  /** When set, the DPS carries `vTotTrib` computed from it instead of `pTotTribSN`. */
  approximateTaxRates?: ApproximateTaxRates | null;
  effectiveFrom: string;
  effectiveUntil: string | null;
  classificationSource: string;
  reviewStatus: ProfileReviewStatus;
  catalogVersion: string | null;
  createdAt: Date;
}

/** Validity window: `effectiveFrom` inclusive, `effectiveUntil` exclusive. */
export function isServiceTaxProfileEffectiveOn(
  profile: Pick<CompanyServiceTaxProfile, 'effectiveFrom' | 'effectiveUntil'>,
  date: string,
): boolean {
  return (
    profile.effectiveFrom <= date &&
    (profile.effectiveUntil === null || date < profile.effectiveUntil)
  );
}
