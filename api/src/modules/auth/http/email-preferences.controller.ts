import { AllowedWhileDeleting } from '@/modules/auth/allowed-while-deleting.decorator';
import {
  Body,
  Controller,
  Header,
  HttpCode,
  NotFoundException,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean } from 'class-validator';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import { data } from '@/shared/http/response';
import { AuthUserService } from '../application/auth-user.service';
import { EmailPreferencesService } from '../application/email-preferences.service';
import { PublicRoute } from '../application/public-route.decorator';

class UpdateEmailPreferencesDto {
  @IsBoolean()
  weeklySummary!: boolean;
}

/**
 * The weekly summary's on/off switch. Internal routes for the Corvo app and the e-mail's own links;
 * not part of the public API document.
 */
@Controller('email-preferences')
@ApiExcludeController()
export class EmailPreferencesController {
  constructor(
    private readonly preferences: EmailPreferencesService,
    private readonly users: AuthUserService,
  ) {}

  /** The signed-in person's own choice (Settings toggle). */
  @AllowedWhileDeleting()
  @Patch()
  @ApiBearerAuth()
  async update(
    @Req() req: RequestWithAuthContext,
    @Body() body: UpdateEmailPreferencesDto,
  ) {
    await this.users.setWeeklySummary(
      req.authContext!.authUserId,
      body.weeklySummary,
    );
    return data({ weeklySummary: body.weeklySummary });
  }

  /**
   * "Stop receiving" from the e-mail: no login, the signed token says who. The token comes in the
   * query (the List-Unsubscribe one-click POST of mail apps) or in the body (the confirmation page).
   */
  @Post('weekly-summary/unsubscribe')
  @PublicRoute()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async unsubscribe(
    @Query('token') queryToken?: string,
    // Plain field, not a DTO: the one-click POST also carries `List-Unsubscribe=One-Click`.
    @Body('token') bodyToken?: string,
  ) {
    const token = [queryToken, bodyToken].find(
      (value) => typeof value === 'string' && value.length <= 200,
    );
    const done = await this.preferences.unsubscribeWeekly(token);
    if (!done)
      throw new NotFoundException({
        code: 'UNSUBSCRIBE_LINK_INVALID',
        message: 'Unsubscribe link not valid',
      });
    return data({ weeklySummary: false });
  }

  @Post('weekly-summary/resubscribe')
  @PublicRoute()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async resubscribe(
    @Query('token') queryToken?: string,
    // Plain field, not a DTO: the one-click POST also carries `List-Unsubscribe=One-Click`.
    @Body('token') bodyToken?: string,
  ) {
    const token = [queryToken, bodyToken].find(
      (value) => typeof value === 'string' && value.length <= 200,
    );
    const done = await this.preferences.resubscribeWeekly(token);
    if (!done)
      throw new NotFoundException({
        code: 'UNSUBSCRIBE_LINK_INVALID',
        message: 'Unsubscribe link not valid',
      });
    return data({ weeklySummary: true });
  }
}
