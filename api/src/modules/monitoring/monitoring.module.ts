import { Module } from '@nestjs/common';
import { EmailModule } from '@/modules/email/email.module';
import { PlatformReadSession } from '@/modules/platform-admin/infra/platform-read-session';
import { MonitorFindingsRepository } from './monitor-findings.repository';
import { MonitorScheduler } from './monitor.scheduler';
import { MonitorService } from './monitor.service';

/**
 * Worker only: the business watchdog. It does not depend on billing, so it also runs in a
 * self-hosted install (where the billing checks are simply skipped).
 */
@Module({
  imports: [EmailModule],
  providers: [
    PlatformReadSession,
    MonitorFindingsRepository,
    MonitorService,
    MonitorScheduler,
  ],
})
export class MonitoringModule {}
