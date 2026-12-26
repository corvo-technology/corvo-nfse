import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { DeletionJobService } from '../application/deletion-job.service';

@Injectable()
export class DeletionScheduler {
  constructor(private readonly job: DeletionJobService) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { waitForCompletion: true })
  async run(): Promise<void> {
    await observeScheduledTask('account.deletion', () => this.job.run());
  }
}
