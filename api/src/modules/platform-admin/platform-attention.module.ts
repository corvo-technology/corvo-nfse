import { Module } from '@nestjs/common';
import { PlatformAttentionController } from './http/platform-attention.controller';
import { PlatformAttentionReadRepository } from './infra/read/platform-attention.read-repository';
import { PlatformHealthReadRepository } from './infra/read/platform-health.read-repository';
import { PlatformAdminCoreModule } from './platform-admin-core.module';

@Module({
  imports: [PlatformAdminCoreModule],
  controllers: [PlatformAttentionController],
  providers: [PlatformAttentionReadRepository, PlatformHealthReadRepository],
  exports: [PlatformAttentionReadRepository, PlatformHealthReadRepository],
})
export class PlatformAttentionModule {}
