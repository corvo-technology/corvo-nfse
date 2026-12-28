import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';
import type { RequestStatus } from './implementation-request';

export type ImplementationRequestAuditAction =
  'implementation_request.status' | 'implementation_request.delete';

/** The platform admin's trail. Records in the transaction of the change it describes. */
export abstract class ImplementationRequestAdminAudit {
  abstract record(
    actor: PlatformAdminActor,
    action: ImplementationRequestAuditAction,
    payload: { requestId: string; status: RequestStatus },
  ): Promise<void>;
}
