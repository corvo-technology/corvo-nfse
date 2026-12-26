import { Controller, Get } from '@nestjs/common';
import { data, type DataEnvelope } from '@/shared/http/response';
import { PlatformAttentionReadRepository } from '../infra/read/platform-attention.read-repository';
import { PlatformHealthReadRepository } from '../infra/read/platform-health.read-repository';
import type {
  PlatformAttention,
  PlatformHealth,
} from '../platform-admin.contract';
import { PlatformAdminRoute } from '../platform-admin.guard';

@PlatformAdminRoute()
@Controller('platform')
export class PlatformAttentionController {
  constructor(
    private readonly attention: PlatformAttentionReadRepository,
    private readonly health: PlatformHealthReadRepository,
  ) {}

  @Get('attention')
  async get(): Promise<DataEnvelope<PlatformAttention>> {
    return data(await this.attention.snapshot(new Date()));
  }

  /** Open problems of the watchdog and the ones resolved in the last 24 hours. */
  @Get('health')
  async getHealth(): Promise<DataEnvelope<PlatformHealth>> {
    return data(await this.health.snapshot(new Date()));
  }
}
