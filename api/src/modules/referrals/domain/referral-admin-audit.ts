import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';

export type ReferralAuditAction =
  | 'referral.payout_paid'
  | 'referral.payout_rejected'
  | 'referral.pix_key_viewed'
  | 'referral.commission_cancelled';

/** The platform admin's trail. Records in the transaction of the change it describes. */
export abstract class ReferralAdminAudit {
  abstract record(
    actor: PlatformAdminActor,
    action: ReferralAuditAction,
    input: {
      userId: string;
      reason?: string | null;
      payload: Record<string, unknown>;
    },
  ): Promise<void>;
}
