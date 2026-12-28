import { Injectable } from '@nestjs/common';
import { PlatformAdminAuditRepository } from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';
import type { RequestStatus } from '../domain/implementation-request';
import {
  ImplementationRequestAdminAudit,
  type ImplementationRequestAuditAction,
} from '../domain/implementation-request-admin-audit';

@Injectable()
export class PlatformImplementationRequestAdminAudit extends ImplementationRequestAdminAudit {
  constructor(private readonly audit: PlatformAdminAuditRepository) {
    super();
  }

  async record(
    actor: PlatformAdminActor,
    action: ImplementationRequestAuditAction,
    payload: { requestId: string; status: RequestStatus },
  ): Promise<void> {
    await this.audit.insert({
      actorUserId: actor.authUserId,
      actorEmail: actor.email,
      action,
      payload,
      success: true,
      ipHash: actor.ipHash,
    });
  }
}
