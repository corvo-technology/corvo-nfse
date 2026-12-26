import { Module } from '@nestjs/common';
import { ReferralAttributionService } from './application/referral-attribution.service';
import { ReferralRulesService } from './application/referral-rules.service';
import { ReferralRepository } from './domain/referral.repository';
import { TypeOrmReferralRepository } from './infra/typeorm-referral.repository';

/** What the sign-up needs, and nothing that depends on the auth module. */
@Module({
  providers: [
    { provide: ReferralRepository, useClass: TypeOrmReferralRepository },
    ReferralRulesService,
    ReferralAttributionService,
  ],
  exports: [
    ReferralRepository,
    ReferralRulesService,
    ReferralAttributionService,
  ],
})
export class ReferralAttributionModule {}
