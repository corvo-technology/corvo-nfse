import type { FiscalSnapshot } from '../fiscal-snapshot.repository';
import type { FiscalCalculationResult } from '../fiscal-calculation-result';
import type { ServiceTaxClassification } from '../classification/service-tax-classification';
import type {
  Obligation,
  TaxApplicability,
} from '../applicability/tax-applicability';

/** A finished fiscal calculation for tests that need an invoice ready to be issued. */
const REQUIRED: Obligation = { status: 'REQUIRED' };
const na = (reason: string): Obligation => ({
  status: 'NOT_APPLICABLE',
  reason,
});

const classification = (): ServiceTaxClassification => ({
  serviceCode: '010601',
  municipalServiceCode: null,
  nbsCode: '010601001',
  cst: '000',
  classCode: '060101',
  operationIndicator: '000000',
  source: 'company_service_profile',
  serviceProfileId: 'sp-1',
  operationNature: 'SERVICE',
  iss: {
    taxation: 'NORMAL',
    rate: '3',
    withholdingDefault: false,
    incidenceMunicipalityCode: '3550308',
  },
  withholding: { policy: 'NONE_CONFIRMED', rates: {} },
  catalogVersions: { nbs: '2026.1' },
  catalogValidated: true,
  justification: 'company service profile',
});

const applicability = (): TaxApplicability => ({
  strategy: 'regular',
  customerRequired: false,
  iss: REQUIRED,
  issWithheld: na('no ISS withholding configured'),
  federalWithholding: na('NONE_CONFIRMED policy'),
  cbs: REQUIRED,
  ibs: REQUIRED,
  specialTreatment: na('no special treatment'),
  collectionWaived: false,
  rulesVersion: '2026.10-r1',
  legalReferences: ['LC 214/2025', 'LC 116/2003'],
});

const calculationResult = (companyId: string): FiscalCalculationResult => ({
  operationId: 'inv-fiscal',
  companyId: companyId,
  competenceDate: '2026-10-13',
  taxRegime: 'LUCRO_PRESUMIDO',
  profileId: 'cfp-1',
  classification: classification(),
  taxableAmounts: { gross: '1000.00', discount: '0.00' },
  taxes: { iss: { base: '1000.00', rate: '3', amount: '30.00' } },
  withholdings: [],
  netReceivableAmount: '970.00',
  applicability: applicability(),
  collectionWaived: false,
  calculationSource: 'legacy',
  calculatorVersion: null,
  catalogVersions: { nbs: '2026.1' },
  rulesVersion: '2026.10-r1',
  legalReferences: ['LC 116/2003'],
  warnings: [],
  requiresReview: false,
  trace: [],
  calculationMemory: [],
});

export const fiscalSnapshotFor = (
  invoiceId: string,
  tenantId: string,
  companyId: string,
): FiscalSnapshot => ({
  id: 'snapshot-1',
  invoiceId,
  tenantId,
  companyId: companyId,
  taxRegime: 'LUCRO_PRESUMIDO',
  profileId: 'cfp-1',
  serviceProfileId: 'sp-1',
  specialTaxRegime: null,
  attempt: 1,
  calculationVersion: '2026.10-r1',
  grossAmount: '1000.00',
  discountAmount: '0.00',
  issAmount: '30.00',
  cbsAmount: null,
  ibsTotalAmount: null,
  netReceivableAmount: '970.00',
  result: calculationResult(companyId),
  calculatedAt: new Date('2026-10-13T12:00:00.000Z'),
});
