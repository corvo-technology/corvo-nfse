import { Module } from '@nestjs/common';
import { CreditsAlertsModule } from '@/modules/credits-alerts/credits-alerts.module';
import { EmailModule } from '@/modules/email/email.module';
import { MeiLimitNoticeService } from './application/mei-limit-notice.service';
import { MeiLimitNoticeScheduler } from './jobs/mei-limit-notice.scheduler';
import { MeiLimitModule } from './mei-limit.module';

/** Worker-only: the e-mails when a MEI company reaches 80% of the yearly limit and when it passes it. */
@Module({
  imports: [MeiLimitModule, CreditsAlertsModule, EmailModule],
  providers: [MeiLimitNoticeService, MeiLimitNoticeScheduler],
  exports: [MeiLimitNoticeService],
})
export class MeiLimitNoticesModule {}
