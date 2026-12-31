import { Module } from '@nestjs/common';
import { PlatformReadSession } from '@/modules/platform-admin/infra/platform-read-session';
import { PortalReachabilityReadModule } from '@/modules/portal-reachability/portal-reachability-read.module';
import { PublicStatusController } from './public-status.controller';
import { PublicStatusService } from './public-status.service';

/** API only: the worker serves just `live` and `ready`, from `HealthModule`. */
@Module({
  imports: [PortalReachabilityReadModule],
  controllers: [PublicStatusController],
  providers: [PlatformReadSession, PublicStatusService],
})
export class PublicStatusModule {}
