import { AllowedWhileDeleting } from '@/modules/auth/allowed-while-deleting.decorator';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import { AuthUserService } from '@/modules/auth/application/auth-user.service';
import { resolveClientIp } from '@/shared/http/client-ip';
import { data } from '@/shared/http/response';
import { ReferralAccountService } from '../application/referral-account.service';
import {
  AcceptReferralTermsDto,
  ReferralPayoutDto,
  ReferralPixCodeDto,
} from './referrals.dto';

type Request = RequestWithAuthContext & { authMode?: string };

/**
 * The person's own referrals. Only a browser session (with CSRF on writes): no API key and no MCP
 * connection on these routes, which are not in the public API contract. The data is the person's,
 * whatever workspace is active. Connected assistants use their own tools (`referral_*`), which
 * call the service with the person of the connection.
 */
@ApiExcludeController()
@AllowedWhileDeleting()
@Controller('referrals')
export class ReferralsController {
  constructor(
    private readonly referrals: ReferralAccountService,
    private readonly users: AuthUserService,
  ) {}

  private userId(req: Request): string {
    const context = req.authContext;
    if (
      !context?.authUserId ||
      req.authMode !== 'cookie' ||
      context.principalType !== 'tenant_member' ||
      context.mcpConnectionId
    )
      throw new ForbiddenException({
        code: 'REFERRAL_SESSION_REQUIRED',
        message:
          'Referrals are only available to a person signed in to the dashboard',
      });
    return context.authUserId;
  }

  private async person(req: Request) {
    const user = await this.users.findById(this.userId(req));
    if (!user)
      throw new ForbiddenException({
        code: 'REFERRAL_SESSION_REQUIRED',
        message: 'Sign in again',
      });
    return { id: user.id, email: user.email };
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  async summary(@Req() req: Request) {
    return data(await this.referrals.summary(this.userId(req)));
  }

  @Get('referred')
  @Header('Cache-Control', 'no-store')
  async referred(@Req() req: Request) {
    return data({ items: await this.referrals.referred(this.userId(req)) });
  }

  @Get('commissions')
  @Header('Cache-Control', 'no-store')
  async commissions(@Req() req: Request) {
    return data({ items: await this.referrals.commissions(this.userId(req)) });
  }

  @Get('payouts')
  @Header('Cache-Control', 'no-store')
  async payouts(@Req() req: Request) {
    return data({ items: await this.referrals.payouts(this.userId(req)) });
  }

  @Post('link')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async link(@Req() req: Request, @Body() body: AcceptReferralTermsDto) {
    return data(
      await this.referrals.acceptAndGetCode(
        this.userId(req),
        body.termsVersion,
      ),
    );
  }

  @Post('pix-key-code')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async pixKeyCode(@Req() req: Request, @Body() body: ReferralPixCodeDto) {
    return data(
      await this.referrals.sendPixKeyCode(
        await this.person(req),
        body.pixKey,
        resolveClientIp(req as never),
      ),
    );
  }

  @Post('payouts')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async requestPayout(
    @Req() req: Request,
    @Body() body: ReferralPayoutDto,
    @Headers('idempotency-key') idempotencyKey: string,
  ) {
    return data(
      await this.referrals.requestPayout(await this.person(req), {
        ...body,
        idempotencyKey,
      }),
    );
  }
}
