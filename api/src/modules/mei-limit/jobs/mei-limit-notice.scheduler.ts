import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { observeScheduledTask } from '@/shared/observability/scheduled-task-telemetry';
import { MeiLimitNoticeService } from '../application/mei-limit-notice.service';

/** Once a day, 10:30 in Brasília: warns the MEI companies that reached 80% or passed the limit. */
@Injectable()
export class MeiLimitNoticeScheduler {
  constructor(private readonly notices: MeiLimitNoticeService) {}

  @Cron('30 10 * * *', { timeZone: 'America/Sao_Paulo' })
  async handle(): Promise<void> {
    await observeScheduledTask('mei-limit.notices', () => this.notices.run());
  }
}
