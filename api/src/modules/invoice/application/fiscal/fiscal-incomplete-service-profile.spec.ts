import {
  fiscalValidationMessage,
  isFiscalValidationMessagePt,
} from '@/modules/invoice/domain/fiscal/validation/fiscal-validator';
import {
  calculationEngine,
  calculationProfile,
  calculationServiceProfile,
} from './testing/calculation-fixtures';
import { defaultInvoice } from './testing/context';

/**
 * Production case: a Simples/MEI note of R$ 9.000 with a service profile that has CST + cClassTrib
 * but no cIndOp. The profile saves fine, then FiscalValidator rejects every emission.
 */
describe.each(['MEI', 'SIMPLES_NACIONAL'] as const)(
  'service profile with CST and cClassTrib but no cIndOp (%s)',
  (taxRegime) => {
    const invoice = defaultInvoice({
      grossAmount: '9000.00',
      service: {
        code: '010101',
        municipalityCode: '3550308',
        description: null,
        fiscal: null,
        serviceProfileId: 'service-profile',
      },
    });
    const engine = (operationIndicator: string | null) =>
      calculationEngine(calculationProfile({ taxRegime }), [
        calculationServiceProfile({
          cst: '000',
          classCode: '000001',
          operationIndicator,
        }),
      ]);

    it('fails in FiscalValidator naming the missing cIndOp in Portuguese', async () => {
      const outcome = await engine(null).calculateNormalized(invoice);
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error.code).toBe('FISCAL_VALIDATION_FAILED');
      expect(outcome.error.step).toBe('FiscalValidator');
      expect(outcome.error.message).toBe(
        'Perfil de serviço incompleto: falta o indicador de operação (cIndOp). Preencha CST, cClassTrib e cIndOp juntos ou deixe os três vazios.',
      );
    });

    it('passes when the three fields are filled', async () => {
      const outcome = await engine('100301').calculateNormalized(invoice);
      expect(outcome.ok).toBe(true);
    });
  },
);

describe('fiscalValidationMessage', () => {
  it('names every missing field', () => {
    expect(
      fiscalValidationMessage([
        { field: 'classification.cst', code: 'X', message: 'x' },
        { field: 'classification.operationIndicator', code: 'X', message: 'x' },
      ]),
    ).toBe(
      'Perfil de serviço incompleto: faltam o CST e o indicador de operação (cIndOp). Preencha CST, cClassTrib e cIndOp juntos ou deixe os três vazios.',
    );
  });

  it('keeps the generic text for issues it does not know', () => {
    const message = fiscalValidationMessage([
      {
        field: 'applicability',
        code: 'TAX_APPLICABILITY_UNKNOWN',
        message: 'x',
      },
    ]);
    expect(message).toBe(
      'The fiscal context failed validation with 1 issue(s)',
    );
    expect(isFiscalValidationMessagePt(message)).toBe(false);
  });
});
