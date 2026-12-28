import { IsIn, IsOptional } from 'class-validator';
import { CursorQuery } from '@/shared/http/pagination';
import {
  REQUEST_STATUSES,
  type RequestStatus,
} from '../domain/implementation-request';

export class ImplementationRequestsQuery extends CursorQuery {
  @IsOptional()
  @IsIn(REQUEST_STATUSES)
  status?: RequestStatus;
}

export class UpdateImplementationRequestDto {
  @IsIn(REQUEST_STATUSES)
  status!: RequestStatus;
}
