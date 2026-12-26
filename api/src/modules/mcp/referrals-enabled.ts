import type { ConfigService } from '@nestjs/config';
import type { ReferralsConfig } from '@/infra/config/configuration.types';

/** REFERRAL_ENABLED (never on in a self-hosted install). */
export function referralsEnabled(config?: ConfigService): boolean {
  return config?.get<ReferralsConfig>('referrals')?.enabled ?? false;
}
