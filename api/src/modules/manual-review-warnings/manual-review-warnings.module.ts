import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CreditsAlertsModule } from '@/modules/credits-alerts/credits-alerts.module';
import { EmailModule } from '@/modules/email/email.module';
import { ManualReviewWarningScheduler } from './jobs/manual-review-warning.scheduler';
import { ManualReviewWarningOrmEntity } from './infra/manual-review-warning.orm-entity';
import { ManualReviewWarningRepository } from './infra/manual-review-warning.repository';
import { ManualReviewWarningService } from './manual-review-warning.service';

/** Worker-only: the e-mails about notes that stay in manual review for days. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ManualReviewWarningOrmEntity]),
    CreditsAlertsModule,
    EmailModule,
  ],
  providers: [
    ManualReviewWarningRepository,
    ManualReviewWarningService,
    ManualReviewWarningScheduler,
  ],
  exports: [ManualReviewWarningService],
})
export class ManualReviewWarningsModule {}
