import { Injectable, NotFoundException } from '@nestjs/common';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import { PlatformAdminAuditRepository } from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';
import type { CursorQuery } from '@/shared/http/pagination';
import type {
  RequestStatus,
  StoredImplementationRequest,
} from '../domain/implementation-request';
import { ImplementationRequestRepository } from '../infra/implementation-request.repository';

const notFound = () =>
  new NotFoundException({
    code: 'IMPLEMENTATION_REQUEST_NOT_FOUND',
    message: 'Implementation request not found',
  });

/**
 * What the platform owner does with the requests. Changing the status and deleting leave an audit
 * event in the same transaction, with the id and the status only.
 */
@Injectable()
export class ImplementationRequestAdminService {
  constructor(
    private readonly requests: ImplementationRequestRepository,
    private readonly audit: PlatformAdminAuditRepository,
    private readonly unitOfWork: UnitOfWorkPort,
  ) {}

  async list(status: RequestStatus | undefined, page: CursorQuery) {
    const [{ data, pagination }, counts] = await Promise.all([
      this.requests.listPage(status, page),
      this.requests.countByStatus(),
    ]);
    return { items: data, ...pagination, counts };
  }

  setStatus(
    actor: PlatformAdminActor,
    id: string,
    status: RequestStatus,
  ): Promise<StoredImplementationRequest> {
    return this.unitOfWork.execute(async () => {
      const current = await this.requests.findForUpdate(id);
      if (!current) throw notFound();
      // Same status again: the retention clock must not restart.
      if (current.status === status) return current;
      const statusChangedAt = new Date();
      await this.requests.setStatus(id, status, statusChangedAt);
      await this.record(actor, 'implementation_request.status', id, status);
      return { ...current, status, statusChangedAt };
    });
  }

  remove(actor: PlatformAdminActor, id: string): Promise<void> {
    return this.unitOfWork.execute(async () => {
      const current = await this.requests.findForUpdate(id);
      if (!current) throw notFound();
      await this.requests.remove(id);
      await this.record(
        actor,
        'implementation_request.delete',
        id,
        current.status,
      );
    });
  }

  private async record(
    actor: PlatformAdminActor,
    action: 'implementation_request.status' | 'implementation_request.delete',
    requestId: string,
    status: RequestStatus,
  ): Promise<void> {
    await this.audit.insert({
      actorUserId: actor.authUserId,
      actorEmail: actor.email,
      action,
      payload: { requestId, status },
      success: true,
      ipHash: actor.ipHash,
    });
  }
}
