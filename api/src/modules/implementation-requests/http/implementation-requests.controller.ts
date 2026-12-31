import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { resolveClientIp } from '@/shared/http/client-ip';
import { data } from '@/shared/http/response';
import { ImplementationRequestService } from '../application/implementation-request.service';
import { brazilianPhone } from '../domain/brazilian-phone';
import { ImplementationRequestDto } from './implementation-request.dto';

/** The form of the public "on-premises setup" page. Not part of the public contract (no SDKs). */
@ApiExcludeController()
@Controller('public/implementation-requests')
@PublicRoute()
export class ImplementationRequestsController {
  constructor(private readonly requests: ImplementationRequestService) {}

  @Post()
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  async create(
    @Req()
    req: {
      headers?: Record<string, string | string[] | undefined>;
      ip?: string;
    },
    @Body() body: ImplementationRequestDto,
  ) {
    const { turnstileToken, whatsapp, ...fields } = body;
    await this.requests.submit(
      {
        ...fields,
        ...(whatsapp
          ? { whatsapp: brazilianPhone(whatsapp) ?? undefined }
          : {}),
      },
      { token: turnstileToken, remoteIp: resolveClientIp(req) },
    );
    return data({ received: true });
  }
}
