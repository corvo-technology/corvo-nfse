import { recordCalculate } from './fiscal.metrics';
jest.mock('./fiscal.metrics', () => ({
  ...jest.requireActual<typeof import('./fiscal.metrics')>('./fiscal.metrics'),
  recordCalculate: jest.fn(),
}));
import { DateTime } from 'luxon';
import { Company } from '@/modules/company/domain/company';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { InvoiceDomainService } from '../../domain/invoice-domain.service';
import { fiscalError } from '../../domain/fiscal/fiscal-error';
import { InvoiceIntakeService } from '../invoice-intake.service';
import { FiscalEngineService } from './fiscal-engine.service';
import { InvoiceCalculationService } from './invoice-calculation.service';
import { calculationEngine } from './testing/calculation-fixtures';
import { contextFor } from './testing/context';
import type { MeiLimitService } from '@/modules/mei-limit/application/mei-limit.service';

const warningsFor = jest.fn();
const serviceWith = (
  intake: InvoiceIntakeService,
  engine: FiscalEngineService,
) =>
  new InvoiceCalculationService(intake, engine, {
    warningsFor,
  } as unknown as MeiLimitService);

describe('InvoiceCalculationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    warningsFor.mockResolvedValue([]);
  });
  const company = Company.create(
    {
      legalName: 'Empresa',
      taxId: '11222333000181',
      taxRegime: 'MEI',
      municipalityCode: '3550308',
      defaultServiceCode: '060101',
    },
    'ten-1',
  );
  const intake = new InvoiceIntakeService(
    { findById: async () => company } as never,
    new InvoiceDomainService(),
  );
  const dto = {
    companyId: company.id,
    service: {},
    amount: 50,
    competenceDate: '2026-01-01',
  };
  it('only injects intake, engine and the MEI limit reader, so it has no write dependencies', () => {
    expect(
      Reflect.getMetadata('design:paramtypes', InvoiceCalculationService),
    ).toEqual([
      InvoiceIntakeService,
      FiscalEngineService,
      expect.any(Function),
    ]);
  });
  it('adds the MEI limit warning of this note to the response, without blocking it', async () => {
    warningsFor.mockResolvedValue([
      { code: 'MEI_LIMIT_EXCEEDED', message: 'passa do teto' },
    ]);
    const result = await serviceWith(intake, calculationEngine()).calculate(
      dto,
      'ten-1',
      'live',
    );
    expect(warningsFor).toHaveBeenCalledWith('ten-1', 'live', company.id, 50);
    expect(result).toHaveProperty('response.status', 'ready');
    const warnings = (
      result as {
        response: { warnings: Array<{ code: string; step: string }> };
      }
    ).response.warnings;
    expect(warnings).toContainEqual(
      expect.objectContaining({ code: 'MEI_LIMIT_EXCEEDED', step: 'Intake' }),
    );
  });
  it('accepts future competence without options.type', async () => {
    const future = DateTime.now()
      .setZone('America/Sao_Paulo')
      .plus({ days: 1 })
      .toISODate();
    if (!future) throw new Error('Invalid date');
    const result = await serviceWith(intake, calculationEngine()).calculate(
      { ...dto, competenceDate: future },
      'ten-1',
      'test',
    );
    expect(result).toHaveProperty('response.competenceDate', future);
    expect(result).toHaveProperty('response.status', 'ready');
    expect(recordCalculate).toHaveBeenCalledWith('ready', expect.any(Number));
  });
  it('adds the intake warnings to the calculation response warnings', async () => {
    const original = await intake.prepare(dto, 'ten-1', 'test', undefined);
    const spy = jest.spyOn(intake, 'prepare').mockResolvedValue({
      ...original,
      warnings: [{ code: 'SIMPLES_RATE_STALE', message: 'update the rate' }],
    });
    const result = await serviceWith(intake, calculationEngine()).calculate(
      dto,
      'ten-1',
      'test',
    );
    spy.mockRestore();
    expect(result).toHaveProperty('response.warnings');
    const warnings = (
      result as {
        response: { warnings: Array<{ code: string; step: string }> };
      }
    ).response.warnings;
    expect(warnings).toContainEqual(
      expect.objectContaining({ code: 'SIMPLES_RATE_STALE', step: 'Intake' }),
    );
  });
  it.each(['INTEGRATION', 'INTERNAL'] as const)(
    'returns an HTTP failure for %s',
    async (category) => {
      const error = fiscalError({
        code: 'FISCAL_INTERNAL_ERROR',
        message: 'private',
        category,
      });
      const engine = {
        calculatePartial: async () => ({
          context: contextFor(),
          result: null,
          error,
        }),
      };
      const result = await serviceWith(intake, engine as never).calculate(
        dto,
        'ten-1',
        'test',
      );
      expect(result).toEqual({ httpError: error });
      expect(recordCalculate).toHaveBeenCalledWith('error', expect.any(Number));
    },
  );
  it('returns blocked for configuration failures', async () => {
    const result = await serviceWith(
      intake,
      new FiscalEngineService([
        {
          name: 'profile',
          required: true,
          execute: async () => ({
            ok: false,
            error: fiscalError({
              code: 'FISCAL_PROFILE_MISSING',
              message: 'profile',
              category: 'CONFIGURATION',
            }),
          }),
        },
      ]),
    ).calculate(dto, 'ten-1', 'test');
    expect(result).toHaveProperty('response.status', 'blocked');
    expect(recordCalculate).toHaveBeenCalledWith('blocked', expect.any(Number));
  });
  it('propagates request normalization failures', async () => {
    await expect(
      serviceWith(intake, calculationEngine()).calculate(
        { ...dto, amount: -1 },
        'ten-1',
        'test',
      ),
    ).rejects.toBeInstanceOf(FiscalValidationError);
    expect(recordCalculate).toHaveBeenCalledWith('error', expect.any(Number));
  });
});
