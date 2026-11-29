import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { ManualReviewWarningService } from '../manual-review-warning.service';

/** Once a day, 10:00 in Brasília: warns about notes that waited too long in manual review. */
@Injectable()
export class ManualReviewWarningScheduler {
  constructor(private readonly warnings: ManualReviewWarningService) {}

  @Cron('0 10 * * *', { timeZone: 'America/Sao_Paulo' })
  async handle(): Promise<void> {
    await observeScheduledTask('manual-review.warnings', () =>
      this.warnings.run(),
    );
  }
}
