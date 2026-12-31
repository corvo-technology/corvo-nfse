import { Controller, Get, Header, NotFoundException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { RawResponse } from '@/shared/http/response.interceptor';
import { NfseMunicipalitiesService } from '../application/nfse-municipalities.service';
import type { MunicipalityList } from '../domain/municipality-list';

/**
 * The municipality list for the public site, in the shape of the file the site ships. 404 until
 * the first good refresh, so the site uses its file. Not in the OpenAPI contract.
 */
@ApiExcludeController()
@Controller('public/nfse-municipalities')
@PublicRoute()
export class PublicNfseMunicipalitiesController {
  constructor(private readonly municipalities: NfseMunicipalitiesService) {}

  @Get()
  @RawResponse()
  @Header('Cache-Control', 'public, max-age=3600')
  async current(): Promise<MunicipalityList> {
    const list = await this.municipalities.current();
    if (!list) throw new NotFoundException();
    return list;
  }
}
