import { Module } from '@nestjs/common';
import { PricingService } from '@/modules/plans/application/pricing.service';
import { PlatformAdminCoreModule } from './platform-admin-core.module';
import { PlatformOverviewController } from './http/platform-overview.controller';
import { PlatformBusinessReadRepository } from './infra/read/platform-business.read-repository';
import { PlatformOverviewReadRepository } from './infra/read/platform-overview.read-repository';

@Module({
  imports: [PlatformAdminCoreModule],
  controllers: [PlatformOverviewController],
  providers: [
    PlatformOverviewReadRepository,
    PlatformBusinessReadRepository,
    PricingService,
  ],
  exports: [PlatformOverviewReadRepository, PlatformBusinessReadRepository],
})
export class PlatformOverviewModule {}
