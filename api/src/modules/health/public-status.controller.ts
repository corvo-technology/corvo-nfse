import { Controller, Get, Header, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { RawResponse } from '@/shared/http/response.interceptor';
import { PublicStatusService } from './public-status.service';

/**
 * For the uptime monitors and the public status page. Not in the OpenAPI contract. Unlike
 * `health/ready`, `api` and `emission` answer 503 when something is wrong, so they can be measured.
 */
@ApiExcludeController()
@PublicRoute()
@Controller('health')
@RawResponse()
export class PublicStatusController {
  constructor(private readonly status: PublicStatusService) {}

  @Get('api')
  @Header('Cache-Control', 'no-store')
  async api(@Res({ passthrough: true }) response: Response) {
    return answer(response, await this.status.api());
  }

  @Get('emission')
  @Header('Cache-Control', 'no-store')
  async emission(@Res({ passthrough: true }) response: Response) {
    return answer(response, await this.status.emission());
  }

  @Get('government')
  @Header('Cache-Control', 'no-store')
  government() {
    return this.status.government();
  }
}

function answer(response: Response, up: boolean) {
  response.status(up ? 200 : 503);
  return { status: up ? 'ok' : 'error' };
}
