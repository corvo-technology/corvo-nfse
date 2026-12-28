import type { CursorPage, CursorQuery } from '@/shared/http/pagination';
import type {
  ImplementationRequest,
  RequestStatus,
  StoredImplementationRequest,
} from './implementation-request';

export abstract class ImplementationRequestRepository {
  /** `false` when the same data already arrived within the window: nothing is stored again. */
  abstract insertUnlessRepeated(input: ImplementationRequest): Promise<boolean>;

  /** Newest first. */
  abstract listPage(
    status: RequestStatus | undefined,
    options: CursorQuery,
  ): Promise<CursorPage<StoredImplementationRequest>>;

  abstract countByStatus(): Promise<Record<RequestStatus, number>>;

  /** Locks the row, so two changes at once cannot read the same previous status. */
  abstract findForUpdate(
    id: string,
  ): Promise<StoredImplementationRequest | null>;

  abstract setStatus(
    id: string,
    status: RequestStatus,
    at: Date,
  ): Promise<void>;

  abstract remove(id: string): Promise<void>;
}
