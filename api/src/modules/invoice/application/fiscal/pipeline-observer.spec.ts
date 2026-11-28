import { Logger } from '@nestjs/common';
import { OtelPipelineObserver } from './pipeline-observer';

describe('OtelPipelineObserver', () => {
  let log: jest.SpyInstance;
  let debug: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  const observer = () =>
    new OtelPipelineObserver({ invoiceId: 'inv-1', companyId: 'co-1' });

  it('logs one line per note, with the steps inside it', () => {
    const o = observer();
    o.stepFinished('classify', 'applied', 3.4);
    o.stepFinished('rtc', 'skipped', 0.2);
    o.pipelineFinished(true, 12.6);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceId: 'inv-1',
        companyId: 'co-1',
        ok: true,
        durationMs: 13,
        steps: [
          { step: 'classify', status: 'applied', durationMs: 3 },
          { step: 'rtc', status: 'skipped', durationMs: 0 },
        ],
      }),
      'fiscal pipeline finished',
    );
  });

  it('keeps the line of each step at debug level', () => {
    const o = observer();
    o.stepFinished('classify', 'applied', 3);
    o.stepFinished('rtc', 'skipped', 1);

    expect(debug).toHaveBeenCalledTimes(2);
    expect(log).not.toHaveBeenCalled();
  });

  it('still logs a failed step at the normal level', () => {
    const o = observer();
    o.stepFinished('classify', 'failed', 250, 'CLASSIFICATION_MISSING');

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        step: 'classify',
        status: 'failed',
        errorCode: 'CLASSIFICATION_MISSING',
      }),
      'fiscal step finished',
    );
    expect(debug).not.toHaveBeenCalled();
  });

  it('does not mix the steps of two notes', () => {
    const first = observer();
    const second = observer();
    first.stepFinished('a', 'applied', 1);
    second.stepFinished('b', 'applied', 1);
    second.pipelineFinished(true, 2);

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        steps: [{ step: 'b', status: 'applied', durationMs: 1 }],
      }),
      'fiscal pipeline finished',
    );
  });
});
