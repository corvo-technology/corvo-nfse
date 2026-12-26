import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { data, type DataEnvelope } from '@/shared/http/response';
import {
  PlatformAdminRoute,
  type RequestWithPlatformAdmin,
} from '../platform-admin.guard';
import type { PlatformRoadmapItem } from '../platform-admin.contract';
import {
  CreatePlatformRoadmapItemDto,
  UpdatePlatformRoadmapItemDto,
} from './platform-roadmap.dto';
import { PlatformRoadmapService } from './platform-roadmap.service';

const idPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new NotFoundException({
      code: 'ROADMAP_ITEM_NOT_FOUND',
      message: 'Roadmap item not found',
    }),
});

/** Roadmap moderation. Anyone who is not the platform owner gets 404 from the guard. Not in the OpenAPI contract. */
@PlatformAdminRoute()
@Controller('platform/roadmap')
export class PlatformRoadmapController {
  constructor(private readonly roadmap: PlatformRoadmapService) {}

  @Get()
  async list(): Promise<DataEnvelope<{ items: PlatformRoadmapItem[] }>> {
    return data({ items: await this.roadmap.list() });
  }

  @Post()
  @HttpCode(201)
  async create(
    @Req() req: RequestWithPlatformAdmin,
    @Body() body: CreatePlatformRoadmapItemDto,
  ): Promise<DataEnvelope<PlatformRoadmapItem>> {
    return data(await this.roadmap.create(req.platformAdmin!, body));
  }

  @Patch(':id')
  async update(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', idPipe) id: string,
    @Body() body: UpdatePlatformRoadmapItemDto,
  ): Promise<DataEnvelope<PlatformRoadmapItem>> {
    return data(await this.roadmap.update(req.platformAdmin!, id, body));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.roadmap.remove(req.platformAdmin!, id);
  }
}
