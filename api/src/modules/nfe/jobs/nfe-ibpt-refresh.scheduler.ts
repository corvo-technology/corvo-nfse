import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { IbptApiClient } from '../infra/ibpt/ibpt-api.client';
import { IbptRateCache } from '../infra/ibpt/ibpt-rate-cache';
import {
  IbptRatesService,
  saoPauloToday,
} from '../infra/ibpt/ibpt-rates.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 7;
const PAUSE_MS = 300;
const MAX_CONSECUTIVE_ERRORS = 3;

/**
 * Daily, refreshes the cached IBPT rates whose validity ends within 7 days (or already ended), one
 * request at a time with a short pause, so a new IBPT version never makes a note wait for the API.
 * Does nothing without `IBPT_API_TOKEN` + `IBPT_CNPJ`. Stops after three failures in a row (API down
 * or credentials refused): the next day tries again.
 */
@Injectable()
export class NfeIbptRefreshScheduler {
  private readonly logger = new Logger(NfeIbptRefreshScheduler.name);

  constructor(
    private readonly api: IbptApiClient,
    private readonly cache: IbptRateCache,
    private readonly rates: IbptRatesService,
  ) {}

  @Cron('30 5 * * *', { timeZone: 'America/Sao_Paulo' })
  async handleDaily(): Promise<void> {
    if (!this.api.enabled) return;
    await observeScheduledTask('nfe.ibpt-refresh', () => this.run());
  }

  async run(now = new Date(), pauseMs = PAUSE_MS): Promise<void> {
    if (!this.api.enabled) return;
    const limit = saoPauloToday(new Date(now.getTime() + WINDOW_DAYS * DAY_MS));
    const due = await this.cache.listEndingBy(limit);
    let refreshed = 0;
    let consecutiveErrors = 0;
    for (const { uf, ncm } of due) {
      const result = await this.rates.refresh(uf, ncm);
      if (result.status === 'found') refreshed += 1;
      consecutiveErrors = result.status === 'error' ? consecutiveErrors + 1 : 0;
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        this.logger.warn(
          `IBPT refresh stopped after ${MAX_CONSECUTIVE_ERRORS} failures in a row (${refreshed} of ${due.length} refreshed)`,
        );
        return;
      }
      if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
    }
    this.logger.log(`IBPT refresh: ${refreshed} of ${due.length} rates`);
  }
}
