import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { NfseMunicipalitiesService } from '../application/nfse-municipalities.service';

/**
 * Daily, reads the Receita's panel and saves the municipality list if it passes the checks. A failure
 * keeps the last good list; the watchdog warns when it stays that way for more than 3 days.
 * Registered only by the cloud worker: a self-hosted install uses the file of the repository.
 */
@Injectable()
export class NfseMunicipalitiesRefreshScheduler {
  private readonly logger = new Logger(NfseMunicipalitiesRefreshScheduler.name);

  constructor(private readonly municipalities: NfseMunicipalitiesService) {}

  @Cron('40 2 * * *', { timeZone: 'America/Sao_Paulo' })
  async handleDaily(): Promise<void> {
    try {
      await observeScheduledTask('nfse.municipalities-refresh', async () => {
        const list = await this.municipalities.refresh();
        this.logger.log(
          `Municipality list refreshed: ${list.counts.total} municipalities as of ${list.source.date}`,
        );
      });
    } catch (error: unknown) {
      this.logger.warn(
        { event: 'nfse_municipalities_refresh_failed', err: error },
        'The municipality list was not refreshed; the last good one stays',
      );
    }
  }
}
