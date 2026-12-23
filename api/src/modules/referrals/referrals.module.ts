import { Module } from '@nestjs/common';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import { PlatformAdminCoreModule } from '@/modules/platform-admin/platform-admin-core.module';
import { OtpModule } from '@/modules/security/otp/otp.module';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { ReferralAccountService } from './application/referral-account.service';
import { ReferralAdminService } from './application/referral-admin.service';
import { ReferralAdminAudit } from './domain/referral-admin-audit';
import { PlatformReferralAdminAudit } from './infra/platform-referral-admin-audit';
import { PublicReferralsController } from './http/public-referrals.controller';
import { ReferralsAdminController } from './http/referrals-admin.controller';
import { ReferralsController } from './http/referrals.controller';
import { ReferralAttributionModule } from './referral-attribution.module';

/** The referral program exists only in the cloud: a self-hosted install has no routes (404). */
@Module({
  imports: [ReferralAttributionModule, OtpModule, PlatformAdminCoreModule],
  controllers: IS_SELF_HOSTED
    ? []
    : [
        ReferralsController,
        ReferralsAdminController,
        PublicReferralsController,
      ],
  providers: IS_SELF_HOSTED
    ? []
    : [
        SecretsCipherService,
        { provide: ReferralAdminAudit, useClass: PlatformReferralAdminAudit },
        ReferralAccountService,
        ReferralAdminService,
      ],
  /** The MCP tools call the service; nothing in a self-hosted install. */
  exports: IS_SELF_HOSTED ? [] : [ReferralAccountService],
})
export class ReferralsModule {}
