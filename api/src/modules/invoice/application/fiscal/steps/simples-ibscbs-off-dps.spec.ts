import { buildDpsXml } from 'open-nfse';
import type { CompanyFiscalProfile } from '@/modules/company/domain/fiscal-profile';
import type { ServiceTaxClassification } from '@/modules/invoice/domain/fiscal/classification/service-tax-classification';
import { DpsBuilder } from '@/modules/invoice/domain/fiscal/dps/dps-builder';
import { TaxTransitionPolicy } from '@/modules/invoice/domain/fiscal/policies/tax-transition.policy';
import { MeiTaxStrategy } from '../strategies/mei-tax.strategy';
import { RegularTaxStrategy } from '../strategies/regular-tax.strategy';
import { SimplesNacionalTaxStrategy } from '../strategies/simples-nacional-tax.strategy';
import { TaxStrategyResolver } from '../strategies/tax-strategy.resolver';
import { contextFor } from '../testing/context';
import { TaxApplicabilityStep } from './tax-applicability.step';

/**
 * FISCAL_SIMPLES_IBSCBS_DECLARATION desligada: a DPS de 2027 do Simples e do MEI
 * tem de sair igual à de antes da chave. O snapshot foi gerado com o código da
 * `main` (sem a chave); não o atualize para fazer este teste passar.
 */
const profile = (
  taxRegime: 'SIMPLES_NACIONAL' | 'MEI',
): CompanyFiscalProfile => ({
  id: 'pf-1',
  tenantId: 'ten-1',
  companyId: 'comp-1',
  taxRegime,
  simpleNational: true,
  specialTaxRegime: null,
  ibsCbsRegularOption: false,
  ibsCbsRegularFrom: null,
  simplesIssRate: null,
  validFrom: '2026-01-01',
  validUntil: null,
  source: 'onboarding',
  reviewStatus: 'approved',
  reviewedBy: null,
  reviewedAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
});

// Complete classification: the codes for the IBSCBS group are available, so
// only the switch keeps the group out of the DPS.
const classification: ServiceTaxClassification = {
  serviceCode: '010101',
  municipalServiceCode: null,
  nbsCode: '115011000',
  cst: '000',
  classCode: '000001',
  operationIndicator: '100301',
  source: 'company_service_profile',
  serviceProfileId: null,
  operationNature: 'SERVICE',
  iss: {
    taxation: 'NORMAL',
    rate: '5.00',
    withholdingDefault: false,
    incidenceMunicipalityCode: '3550308',
  },
  withholding: { policy: 'NONE_CONFIRMED', rates: {} },
  catalogVersions: {},
  catalogValidated: true,
  justification: 'test fixture',
};

const xmlFor = async (
  taxRegime: 'SIMPLES_NACIONAL' | 'MEI',
  layout: 'rtc-v1.01' | 'nt009-r1',
): Promise<string> => {
  // No argument: the strategies' default, which is the switch off.
  const step = new TaxApplicabilityStep(
    new TaxStrategyResolver([
      new MeiTaxStrategy(),
      new SimplesNacionalTaxStrategy(),
      new RegularTaxStrategy(),
    ]),
    new TaxTransitionPolicy(),
  );
  const outcome = await step.execute(
    contextFor({
      companyProfile: profile(taxRegime),
      classification,
      invoice: { competenceDate: '2027-01-05', customer: null },
    }),
  );
  if (!outcome.ok) throw new Error(outcome.error.code);
  const applicability = outcome.value.context.applicability;
  if (applicability === undefined) throw new Error('no applicability');

  const dps = await new DpsBuilder().build(
    {
      result: {
        operationId: 'inv-1',
        companyId: 'comp-1',
        competenceDate: '2027-01-05',
        taxRegime,
        profileId: 'pf-1',
        classification,
        taxableAmounts: { gross: '1000.00', discount: '0.00' },
        taxes: {},
        withholdings: [],
        netReceivableAmount: '1000.00',
        applicability,
        collectionWaived: false,
        calculationSource: 'legacy',
        calculatorVersion: null,
        catalogVersions: {},
        rulesVersion: applicability.rulesVersion,
        legalReferences: [],
        warnings: [],
        requiresReview: false,
        trace: [],
        calculationMemory: [],
      },
      invoice: {
        number: '1',
        serie: '1',
        issuedAt: '2027-01-05T12:00:00.000Z',
        competenceDate: '2027-01-05',
        description: 'Consultoria em TI',
        municipalityCode: '3550308',
        environment: 'test',
        customer: null,
        discountAmount: '0.00',
      },
      emitente: {
        cnpj: '11222333000181',
        municipalReg: null,
        municipalityCode: '3550308',
        specialTaxRegime: null,
        simplesIssRate: null,
        ...(taxRegime === 'SIMPLES_NACIONAL'
          ? { simplesTotTrib: { regApTribSN: 1 as const, totalRate: '6.54' } }
          : {}),
      },
    },
    layout,
  );
  if (!dps.ok) throw new Error(dps.error.code);
  return buildDpsXml(dps.value, {
    layout: layout === 'nt009-r1' ? 'nt009-r1' : 'v1.01',
  });
};

describe('chave do IBSCBS do Simples desligada: DPS de 2027 inalterada', () => {
  it.each([
    ['SIMPLES_NACIONAL', 'rtc-v1.01'],
    ['SIMPLES_NACIONAL', 'nt009-r1'],
    ['MEI', 'rtc-v1.01'],
    ['MEI', 'nt009-r1'],
  ] as const)('%s no leiaute %s', async (taxRegime, layout) => {
    const xml = await xmlFor(taxRegime, layout);
    expect(xml).not.toContain('<IBSCBS>');
    expect(xml).toMatchSnapshot();
  });
});
