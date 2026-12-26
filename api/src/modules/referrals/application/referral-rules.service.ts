import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ReferralsConfig } from '@/infra/config/configuration.types';
import { REFERRAL_TERMS_VERSION } from '../domain/terms';

export type ReferralRules = ReferralsConfig & { termsVersion: string };

/** The rules in force, read from the environment. */
@Injectable()
export class ReferralRulesService {
  constructor(private readonly config: ConfigService) {}

  current(): ReferralRules {
    return {
      ...this.config.getOrThrow<ReferralsConfig>('referrals'),
      termsVersion: REFERRAL_TERMS_VERSION,
    };
  }
}
