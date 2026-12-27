import { Module } from '@nestjs/common';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { RoadmapModule } from '@/modules/roadmap/roadmap.module';
import { PlatformAdminCoreModule } from './platform-admin-core.module';
import { PlatformRoadmapController } from './roadmap/platform-roadmap.controller';
import { PlatformRoadmapService } from './roadmap/platform-roadmap.service';

@Module({
  imports: [PlatformAdminCoreModule, RoadmapModule],
  // The roadmap is a cloud feature: a self-hosted install has no such route (404).
  controllers: IS_SELF_HOSTED ? [] : [PlatformRoadmapController],
  providers: [PlatformRoadmapService],
  exports: [PlatformRoadmapService],
})
export class PlatformRoadmapModule {}
