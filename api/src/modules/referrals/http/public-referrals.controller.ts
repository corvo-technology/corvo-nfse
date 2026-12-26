import { Controller, Get, Header } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { data } from '@/shared/http/response';
import { ReferralRulesService } from '../application/referral-rules.service';

/** The rules in force, for the public pages. No login, nothing about anyone. */
@ApiExcludeController()
@Controller('public/referrals')
@PublicRoute()
export class PublicReferralsController {
  constructor(private readonly rules: ReferralRulesService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  current() {
    return data(this.rules.current());
  }
}
