import { Module } from '@nestjs/common';
import { AccountDeletionCoreModule } from './account-deletion-core.module';
import { DeletionJobService } from './application/deletion-job.service';
import { DeletionScheduler } from './jobs/deletion.scheduler';

/** Worker only. */
@Module({
  imports: [AccountDeletionCoreModule],
  providers: [DeletionJobService, DeletionScheduler],
})
export class AccountDeletionJobsModule {}
