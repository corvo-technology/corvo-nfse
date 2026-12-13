import { Controller, Get } from '@nestjs/common';
import { data, type DataEnvelope } from '@/shared/http/response';
import { PlatformAdminRoute } from '../platform-admin.guard';
import type {
  PlatformBusiness,
  PlatformOverview,
} from '../platform-admin.contract';
import { PlatformBusinessReadRepository } from '../infra/read/platform-business.read-repository';
import { PlatformOverviewReadRepository } from '../infra/read/platform-overview.read-repository';

@PlatformAdminRoute()
@Controller('platform/overview')
export class PlatformOverviewController {
  constructor(
    private readonly repository: PlatformOverviewReadRepository,
    private readonly business: PlatformBusinessReadRepository,
  ) {}

  @Get()
  async overview(): Promise<DataEnvelope<PlatformOverview>> {
    return data(await this.repository.snapshot(new Date()));
  }

  /** The month's business numbers (subscribers, MRR, revenue, documents). */
  @Get('business')
  async businessNumbers(): Promise<DataEnvelope<PlatformBusiness>> {
    return data(await this.business.snapshot(new Date()));
  }
}
