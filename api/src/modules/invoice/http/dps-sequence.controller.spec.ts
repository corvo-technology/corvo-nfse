import { DpsSequenceController } from './dps-sequence.controller';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import {
  explainRejection,
  rejectionCode,
} from '@/infra/external/nfse/rejection-guidance';

describe('DpsSequenceController', () => {
  const req = {
    authContext: { activeTenantId: 't1', executionEnvironment: 'live' },
  } as unknown as RequestWithAuthContext;
  const sequences = {
    current: jest.fn(),
    raiseTo: jest.fn(),
    reserveNext: jest.fn(),
    numberingCheckedAt: jest.fn(),
    markNumberingChecked: jest.fn(),
    changeSeriesIfUnused: jest.fn(),
  };
  const controller = new DpsSequenceController(sequences);

  beforeEach(() => jest.clearAllMocks());

  it('reads the numbering of the company in the caller environment', async () => {
    sequences.current.mockResolvedValue({ series: '1', lastNumber: 7 });
    expect(await controller.get('c1', req)).toEqual({
      data: { series: '1', lastNumber: 7 },
    });
    expect(sequences.current).toHaveBeenCalledWith('c1', 't1', 'live');
  });

  it('sets the last number and hands back what the sequence now holds', async () => {
    sequences.current.mockResolvedValue({ series: '1', lastNumber: 7 });
    sequences.raiseTo.mockResolvedValue({ series: '1', lastNumber: 120 });
    expect(await controller.set('c1', { lastNumber: 120 }, req)).toEqual({
      data: { series: '1', lastNumber: 120 },
    });
    expect(sequences.raiseTo).toHaveBeenCalledWith('c1', 't1', 'live', 120);
  });
});

describe('DpsSequenceController lowering', () => {
  const req = {
    authContext: { activeTenantId: 't1', executionEnvironment: 'live' },
  } as unknown as RequestWithAuthContext;
  const sequences = {
    current: jest.fn(),
    raiseTo: jest.fn(),
    reserveNext: jest.fn(),
    numberingCheckedAt: jest.fn(),
    markNumberingChecked: jest.fn(),
    changeSeriesIfUnused: jest.fn(),
  };
  const controller = new DpsSequenceController(sequences);

  it('rejects a number lower than one already used, without touching the sequence', async () => {
    sequences.current.mockResolvedValue({ series: '1', lastNumber: 50 });
    await expect(
      controller.set('c1', { lastNumber: 10 }, req),
    ).rejects.toMatchObject({
      response: { code: 'DPS_NUMBER_BELOW_CURRENT' },
    });
    expect(sequences.raiseTo).not.toHaveBeenCalled();
  });

  it('accepts the same number again', async () => {
    sequences.current.mockResolvedValue({ series: '1', lastNumber: 50 });
    sequences.raiseTo.mockResolvedValue({ series: '1', lastNumber: 50 });
    await controller.set('c1', { lastNumber: 50 }, req);
    expect(sequences.raiseTo).toHaveBeenCalled();
  });
});

describe('DpsSequenceController series', () => {
  const req = {
    authContext: { activeTenantId: 't1', executionEnvironment: 'live' },
  } as unknown as RequestWithAuthContext;
  const sequences = {
    current: jest.fn(),
    raiseTo: jest.fn(),
    reserveNext: jest.fn(),
    numberingCheckedAt: jest.fn(),
    markNumberingChecked: jest.fn(),
    changeSeriesIfUnused: jest.fn(),
  };
  const controller = new DpsSequenceController(sequences);

  beforeEach(() => jest.clearAllMocks());

  it('changes the series before any DPS and hands back the new numbering', async () => {
    sequences.changeSeriesIfUnused.mockResolvedValue('changed');
    sequences.current.mockResolvedValue({ series: '7', lastNumber: 0 });
    expect(await controller.set('c1', { series: '007' }, req)).toEqual({
      data: { series: '7', lastNumber: 0 },
    });
    expect(sequences.changeSeriesIfUnused).toHaveBeenCalledWith(
      'c1',
      't1',
      'live',
      '7',
    );
    expect(sequences.raiseTo).not.toHaveBeenCalled();
  });

  it('is a no-op when the series is already the active one', async () => {
    sequences.changeSeriesIfUnused.mockResolvedValue('unchanged');
    sequences.current.mockResolvedValue({ series: '2', lastNumber: 9 });
    await controller.set('c1', { series: '2' }, req);
    expect(sequences.raiseTo).not.toHaveBeenCalled();
  });

  it('a number below the current one refuses the whole request: the series is not changed', async () => {
    sequences.current.mockResolvedValue({ series: '2', lastNumber: 50 });
    await expect(
      controller.set('c1', { series: '2', lastNumber: 10 }, req),
    ).rejects.toMatchObject({
      response: { code: 'DPS_NUMBER_BELOW_CURRENT' },
    });
    expect(sequences.changeSeriesIfUnused).not.toHaveBeenCalled();
    expect(sequences.raiseTo).not.toHaveBeenCalled();
  });

  it('a new series with a number changes the series, then raises the number', async () => {
    sequences.current
      .mockResolvedValueOnce({ series: '1', lastNumber: 0 })
      .mockResolvedValueOnce({ series: '7', lastNumber: 0 });
    sequences.changeSeriesIfUnused.mockResolvedValue('changed');
    sequences.raiseTo.mockResolvedValue({ series: '7', lastNumber: 120 });
    await controller.set('c1', { series: '7', lastNumber: 120 }, req);
    expect(sequences.changeSeriesIfUnused).toHaveBeenCalled();
    expect(sequences.raiseTo).toHaveBeenCalledWith('c1', 't1', 'live', 120);
  });

  it('answers 422 DPS_SERIES_LOCKED once a DPS number was reserved', async () => {
    sequences.changeSeriesIfUnused.mockResolvedValue('locked');
    await expect(
      controller.set('c1', { series: '2' }, req),
    ).rejects.toMatchObject({ response: { code: 'DPS_SERIES_LOCKED' } });
  });

  it.each(['0', '90000', 'ab'])(
    'answers 422 DPS_SERIES_INVALID for %p without touching the repository',
    async (series) => {
      await expect(controller.set('c1', { series }, req)).rejects.toMatchObject(
        { response: { code: 'DPS_SERIES_INVALID' } },
      );
      expect(sequences.changeSeriesIfUnused).not.toHaveBeenCalled();
    },
  );

  it('changes the series and then raises the number of the new series', async () => {
    sequences.changeSeriesIfUnused.mockResolvedValue('changed');
    sequences.current.mockResolvedValue({ series: '2', lastNumber: 0 });
    sequences.raiseTo.mockResolvedValue({ series: '2', lastNumber: 40 });
    await controller.set('c1', { series: '2', lastNumber: 40 }, req);
    expect(sequences.raiseTo).toHaveBeenCalledWith('c1', 't1', 'live', 40);
  });

  it('asks for at least one of series and lastNumber', async () => {
    await expect(controller.set('c1', {}, req)).rejects.toMatchObject({
      response: { code: 'DPS_SEQUENCE_EMPTY' },
    });
  });
});

describe('E0014 guidance', () => {
  it('tells the user how to continue the numbering', () => {
    const text = explainRejection('Rejeição da Receita [E0014]: já existe');
    expect(text).toContain('E0014');
    expect(text).toContain('Esse número de nota já foi usado');
    expect(text).toContain('configurações da empresa');
  });

  it('maps E0014 to its own code and leaves other codes alone', () => {
    expect(rejectionCode('E0014')).toBe('DPS_NUMBER_ALREADY_USED');
    expect(rejectionCode('E0120')).toBe('E0120');
  });
});
