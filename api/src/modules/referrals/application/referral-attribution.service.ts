import { Injectable, Logger } from '@nestjs/common';
import { normalizeEmailKey } from '@/modules/auth/domain/email-key';
import { ReferralRepository } from '../domain/referral.repository';
import { isReferralCode } from '../domain/referral-code';
import { ReferralRulesService } from './referral-rules.service';

/** Records who brought a new account. Called once, when the account is created. */
@Injectable()
export class ReferralAttributionService {
  private readonly logger = new Logger(ReferralAttributionService.name);

  constructor(
    private readonly repository: ReferralRepository,
    private readonly rules: ReferralRulesService,
  ) {}

  /** Never throws: a referral problem must not get in the way of a sign-up. */
  async attribute(
    account: { id: string; email: string },
    code: unknown,
  ): Promise<void> {
    try {
      if (!this.rules.current().enabled || !isReferralCode(code)) return;
      await this.repository.write(async () => {
        const referrer = await this.repository.referrerByCode(code);
        if (
          !referrer ||
          referrer.id === account.id ||
          normalizeEmailKey(referrer.email) === normalizeEmailKey(account.email)
        )
          return;
        await this.repository.createReferral(referrer.id, account.id);
      });
    } catch (error) {
      this.logger.warn({
        event: 'referral_attribution_failed',
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }
}
