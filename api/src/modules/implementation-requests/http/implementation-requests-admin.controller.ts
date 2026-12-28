import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
} from '@nestjs/common';
import {
  PlatformAdminRoute,
  type RequestWithPlatformAdmin,
} from '@/modules/platform-admin/platform-admin.guard';
import { data } from '@/shared/http/response';
import { ImplementationRequestAdminService } from '../application/implementation-request-admin.service';
import {
  ImplementationRequestsQuery,
  UpdateImplementationRequestDto,
} from './implementation-requests-admin.dto';

const idPipe = new ParseUUIDPipe({
  exceptionFactory: () =>
    new NotFoundException({
      code: 'IMPLEMENTATION_REQUEST_NOT_FOUND',
      message: 'Implementation request not found',
    }),
});

/** The requests received by the on-premises setup page. Everyone else gets 404; not in the OpenAPI contract. */
@PlatformAdminRoute()
@Controller('platform/implementation-requests')
export class PlatformImplementationRequestsController {
  constructor(private readonly admin: ImplementationRequestAdminService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Query() { status, ...page }: ImplementationRequestsQuery) {
    return data(await this.admin.list(status, page));
  }

  @Patch(':id')
  async update(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', idPipe) id: string,
    @Body() body: UpdateImplementationRequestDto,
  ) {
    return data(
      await this.admin.setStatus(req.platformAdmin!, id, body.status),
    );
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.admin.remove(req.platformAdmin!, id);
  }
}
