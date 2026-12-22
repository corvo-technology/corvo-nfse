import { Injectable } from '@nestjs/common';
import {
  PlatformAdminAuditRepository,
  type PlatformAuditAction,
} from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';
import {
  ReferralAdminAudit,
  type ReferralAuditAction,
} from '../domain/referral-admin-audit';

@Injectable()
export class PlatformReferralAdminAudit extends ReferralAdminAudit {
  constructor(private readonly audit: PlatformAdminAuditRepository) {
    super();
  }

  async record(
    actor: PlatformAdminActor,
    action: ReferralAuditAction,
    input: {
      userId: string;
      reason?: string | null;
      payload: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.audit.insert({
      actorUserId: actor.authUserId,
      actorEmail: actor.email,
      // The column is free text; the admin screen has a label for each of these.
      action: action as string as PlatformAuditAction,
      targetUserId: input.userId,
      reason: input.reason ?? null,
      payload: input.payload,
      success: true,
      ipHash: actor.ipHash,
    });
  }
}
