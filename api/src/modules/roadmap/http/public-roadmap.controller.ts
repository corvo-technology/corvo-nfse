import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { data, type DataEnvelope } from '@/shared/http/response';
import {
  RoadmapService,
  type RoadmapItemView,
} from '../application/roadmap.service';

/** The roadmap for the public site: only the items, never who suggested or liked. Not in the OpenAPI contract. */
@ApiExcludeController()
@Controller('public/roadmap')
@PublicRoute()
export class PublicRoadmapController {
  constructor(private readonly roadmap: RoadmapService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  async list(): Promise<DataEnvelope<{ items: RoadmapItemView[] }>> {
    return data({ items: await this.roadmap.publicItems() });
  }
}
