import { Module } from '@nestjs/common';
import { EmailModule } from '@/modules/email/email.module';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { RoadmapNotifier } from './application/roadmap.notifier';
import { RoadmapService } from './application/roadmap.service';
import { PublicRoadmapController } from './http/public-roadmap.controller';
import { RoadmapController } from './http/roadmap.controller';
import { IRoadmapRepository } from './domain/roadmap';
import { RoadmapRepository } from './infra/roadmap.repository';

/** The roadmap exists only in the cloud: a self-hosted install has no roadmap routes (404). */
@Module({
  imports: [EmailModule],
  controllers: IS_SELF_HOSTED
    ? []
    : [RoadmapController, PublicRoadmapController],
  providers: [
    { provide: IRoadmapRepository, useClass: RoadmapRepository },
    RoadmapService,
    RoadmapNotifier,
  ],
  exports: [IRoadmapRepository, RoadmapService],
})
export class RoadmapModule {}
