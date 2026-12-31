import type { CompanyFiscalProfile } from '@/modules/company/domain/fiscal-profile';
import type { ServiceTaxClassification } from '@/modules/invoice/domain/fiscal/classification/service-tax-classification';
import type { FiscalError } from '@/modules/invoice/domain/fiscal/fiscal-error';
import type { StepOutcome } from '@/modules/invoice/domain/fiscal/fiscal-step';
import { TaxTransitionPolicy } from '@/modules/invoice/domain/fiscal/policies/tax-transition.policy';
import type { Result } from '@/modules/invoice/domain/fiscal/result';
import type { SimplesIbsCbsDeclarationMode } from '../strategies/ibscbs-declaration';
import { MeiTaxStrategy } from '../strategies/mei-tax.strategy';
import { RegularTaxStrategy } from '../strategies/regular-tax.strategy';
import { SimplesNacionalTaxStrategy } from '../strategies/simples-nacional-tax.strategy';
import { TaxStrategyResolver } from '../strategies/tax-strategy.resolver';
import { contextFor } from '../testing/context';
import { TaxApplicabilityStep } from './tax-applicability.step';

const profile = (
  overrides: Partial<CompanyFiscalProfile> = {},
): CompanyFiscalProfile => ({
  id: 'pf-1',
  tenantId: 'ten-1',
  companyId: 'comp-1',
  taxRegime: 'SIMPLES_NACIONAL',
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
  ...overrides,
});

const classification = (
  overrides: Partial<ServiceTaxClassification> = {},
): ServiceTaxClassification => ({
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
  ...overrides,
});

const stepOf = (mode?: SimplesIbsCbsDeclarationMode): TaxApplicabilityStep =>
  new TaxApplicabilityStep(
    new TaxStrategyResolver([
      new MeiTaxStrategy(mode),
      new SimplesNacionalTaxStrategy(mode),
      new RegularTaxStrategy(),
    ]),
    new TaxTransitionPolicy(),
  );

const run = async (
  mode: SimplesIbsCbsDeclarationMode | undefined,
  regime: 'SIMPLES_NACIONAL' | 'MEI',
  competenceDate: string,
  extra: {
    classification?: Partial<ServiceTaxClassification>;
    profile?: Partial<CompanyFiscalProfile>;
  } = {},
): Promise<Result<StepOutcome, FiscalError>> =>
  stepOf(mode).execute(
    contextFor({
      companyProfile: profile({ taxRegime: regime, ...extra.profile }),
      classification: classification(extra.classification),
      invoice: { competenceDate, customer: null },
    }),
  );

const applicabilityOf = (result: Result<StepOutcome, FiscalError>) => {
  if (!result.ok) throw new Error(`step failed: ${result.error.code}`);
  const applicability = result.value.context.applicability;
  if (applicability === undefined) throw new Error('no applicability');
  return applicability;
};

describe('Simples Nacional / MEI: declaração do grupo IBSCBS (Ato Conjunto RFB/CGIBS 27/2026)', () => {
  describe('chave desligada (padrão)', () => {
    it.each([undefined, 'off' as const])(
      'Simples em 2027 segue sem declarar (modo %s)',
      async (mode) => {
        const a = applicabilityOf(
          await run(mode, 'SIMPLES_NACIONAL', '2027-01-05'),
        );
        expect(a.ibscbsDeclaration).toBeUndefined();
        expect(a.cbs.status).toBe('NOT_APPLICABLE');
        expect(a.ibs.status).toBe('NOT_APPLICABLE');
      },
    );

    it('MEI em 2027 segue sem declarar', async () => {
      const a = applicabilityOf(await run('off', 'MEI', '2027-01-05'));
      expect(a.ibscbsDeclaration).toBeUndefined();
    });
  });

  describe('modo simples', () => {
    it('declara a partir de 01/03/2027 (dia da vigência)', async () => {
      const a = applicabilityOf(
        await run('simples', 'SIMPLES_NACIONAL', '2027-03-01'),
      );
      expect(a.ibscbsDeclaration).toBe(true);
      // Sem valores: cbs/ibs não são REQUIRED, então a Calculadora RTC não é chamada.
      expect(a.cbs.status).toBe('NOT_APPLICABLE');
      expect(a.ibs.status).toBe('NOT_APPLICABLE');
      expect(a.legalReferences).toContainEqual(
        expect.stringContaining('nº 27/2026'),
      );
    });

    it.each(['2026-12-31', '2027-01-01', '2027-02-28'])(
      'ainda não declara em %s',
      async (date) => {
        const a = applicabilityOf(
          await run('simples', 'SIMPLES_NACIONAL', date),
        );
        expect(a.ibscbsDeclaration).toBeUndefined();
        expect(a.legalReferences).not.toContainEqual(
          expect.stringContaining('nº 27/2026'),
        );
      },
    );

    it('não declara o MEI', async () => {
      const a = applicabilityOf(await run('simples', 'MEI', '2027-03-05'));
      expect(a.ibscbsDeclaration).toBeUndefined();
    });

    it('exige a classificação completa (CST, cClassTrib, cIndOp e NBS)', async () => {
      const result = await run('simples', 'SIMPLES_NACIONAL', '2027-03-05', {
        classification: { cst: null, nbsCode: null },
      });
      if (result.ok) throw new Error('expected a failure');
      expect(result.error.code).toBe('FISCAL_CLASSIFICATION_REQUIRED');
      expect(result.error.details).toMatchObject({
        missingFields: ['service.fiscal.nbsCode', 'service.fiscal.cst'],
      });
    });

    it('exige a classificação validada no catálogo oficial', async () => {
      const result = await run('simples', 'SIMPLES_NACIONAL', '2027-03-05', {
        classification: { catalogValidated: false },
      });
      if (result.ok) throw new Error('expected a failure');
      expect(result.error.code).toBe('FISCAL_CLASSIFICATION_INVALID');
    });

    it.each(['2027-01-05', '2027-03-05'])(
      'não mexe no caminho da opção pelo regime regular em %s (segue REQUIRED, sem declaração)',
      async (date) => {
        const a = applicabilityOf(
          await run('simples', 'SIMPLES_NACIONAL', date, {
            profile: {
              ibsCbsRegularOption: true,
              ibsCbsRegularFrom: '2027-01-01',
            },
          }),
        );
        expect(a.ibscbsDeclaration).toBeUndefined();
        expect(a.cbs.status).toBe('REQUIRED');
        expect(a.ibs.status).toBe('REQUIRED');
      },
    );
  });

  describe('modo simples-mei', () => {
    it('o MEI declara a partir de 01/03/2027', async () => {
      const a = applicabilityOf(await run('simples-mei', 'MEI', '2027-03-01'));
      expect(a.ibscbsDeclaration).toBe(true);
      expect(a.cbs.status).toBe('NOT_APPLICABLE');
    });

    it('o MEI não declara na véspera (28/02/2027)', async () => {
      const a = applicabilityOf(await run('simples-mei', 'MEI', '2027-02-28'));
      expect(a.ibscbsDeclaration).toBeUndefined();
    });

    it('o Simples ME/EPP também declara, na mesma data', async () => {
      const eve = applicabilityOf(
        await run('simples-mei', 'SIMPLES_NACIONAL', '2027-02-28'),
      );
      expect(eve.ibscbsDeclaration).toBeUndefined();
      const day = applicabilityOf(
        await run('simples-mei', 'SIMPLES_NACIONAL', '2027-03-01'),
      );
      expect(day.ibscbsDeclaration).toBe(true);
    });
  });
});
