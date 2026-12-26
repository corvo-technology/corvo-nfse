import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  PlatformAdminGuard,
  type RequestWithPlatformAdmin,
} from '@/modules/platform-admin/platform-admin.guard';
import { CursorQuery } from '@/shared/http/pagination';
import { data } from '@/shared/http/response';
import { ReferralAdminService } from '../application/referral-admin.service';
import { ReferralReasonDto } from './referrals.dto';

/** Manual payouts. The platform admin guard answers 404 to everyone else. */
@ApiExcludeController()
@Controller('referrals-admin')
@UseGuards(PlatformAdminGuard)
export class ReferralsAdminController {
  constructor(private readonly admin: ReferralAdminService) {}

  @Get('payouts')
  @Header('Cache-Control', 'no-store')
  async overview(@Req() req: RequestWithPlatformAdmin) {
    return data(await this.admin.overview(req.platformAdmin!));
  }

  @Get('commissions')
  @Header('Cache-Control', 'no-store')
  commissions(@Query() query: CursorQuery) {
    return this.admin.commissions(query);
  }

  @Post('payouts/:id/pix-key')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async pixKey(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return data(await this.admin.revealPixKey(req.platformAdmin!, id));
  }

  @Post('payouts/:id/paid')
  @HttpCode(200)
  async paid(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return data(await this.admin.markPaid(req.platformAdmin!, id));
  }

  @Post('payouts/:id/reject')
  @HttpCode(200)
  async reject(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ReferralReasonDto,
  ) {
    return data(await this.admin.reject(req.platformAdmin!, id, body.reason));
  }

  @Post('commissions/:id/cancel')
  @HttpCode(200)
  async cancel(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ReferralReasonDto,
  ) {
    return data(
      await this.admin.cancelCommission(req.platformAdmin!, id, body.reason),
    );
  }
}
