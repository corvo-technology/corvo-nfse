import { Logger } from '@nestjs/common';
import { recordFiscalPipeline, recordFiscalStep } from './fiscal.metrics';
import type { PipelineObserver } from '../../domain/fiscal/fiscal-pipeline';

/**
 * Metrics for every step; logs one line per note (with the steps inside it) instead of one per
 * step. The per-step line is still written at debug level, and a failed step is always logged.
 */
export class OtelPipelineObserver implements PipelineObserver {
  private readonly logger = new Logger('FiscalPipeline');
  private readonly steps: {
    step: string;
    status: string;
    durationMs: number;
  }[] = [];
  constructor(
    private readonly context: {
      invoiceId: string;
      companyId: string;
      correlationId?: string;
    },
  ) {}

  stepFinished(
    step: string,
    status: 'applied' | 'skipped' | 'failed',
    durationMs: number,
    errorCode?: string,
  ): void {
    recordFiscalStep(step, status, durationMs, errorCode);
    this.steps.push({ step, status, durationMs: Math.round(durationMs) });
    const fields = {
      ...this.context,
      step,
      status,
      errorCode,
      durationMs: Math.round(durationMs),
    };
    if (status === 'failed') this.logger.log(fields, 'fiscal step finished');
    else this.logger.debug(fields, 'fiscal step finished');
  }

  pipelineFinished(ok: boolean, durationMs: number, errorCode?: string): void {
    recordFiscalPipeline(ok, durationMs);
    this.logger.log(
      {
        ...this.context,
        ok,
        errorCode,
        durationMs: Math.round(durationMs),
        steps: this.steps,
      },
      'fiscal pipeline finished',
    );
  }
}
