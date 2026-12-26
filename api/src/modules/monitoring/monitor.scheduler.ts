import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { LOCK_PORT } from '@/infra/redis/redis.constants';
import type { LockPort } from '@/infra/redis/lock.port';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { MonitorService } from './monitor.service';

/**
 * Hourly, at minute 15: one quarter of an hour after the payment check (minute 0), so a payment the
 * check just fixed is not reported. Registered only in the worker module, so the API never runs it;
 * the lock keeps it to one run when several workers are up.
 */
@Injectable()
export class MonitorScheduler {
  private readonly logger = new Logger(MonitorScheduler.name);

  constructor(
    private readonly config: ConfigService,
    private readonly monitor: MonitorService,
    @Inject(LOCK_PORT) private readonly locks: LockPort,
  ) {}

  @Cron('15 * * * *', { waitForCompletion: true })
  async handle(): Promise<void> {
    if (!(this.config.get<boolean>('MONITOR_ENABLED') ?? false)) return;
    try {
      await observeScheduledTask('monitoring.watchdog', () => this.run());
    } catch (error: unknown) {
      this.logger.error({ event: 'monitor_job_failed', err: error });
    }
  }

  async run(): Promise<void> {
    const lock = await this.locks.acquire('monitoring:watchdog', {
      ttlMs: 10 * 60_000,
    });
    if (!lock) return;
    try {
      await this.monitor.run();
    } finally {
      await this.locks.release(lock);
    }
  }
}
