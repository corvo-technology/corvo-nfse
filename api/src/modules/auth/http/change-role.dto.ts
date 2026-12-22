import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import {
  TENANT_MEMBERSHIP_ROLES,
  type TenantMembershipRole,
} from '../domain/permission';

export class ChangeRoleDto {
  @ApiProperty({ enum: TENANT_MEMBERSHIP_ROLES })
  @IsIn(TENANT_MEMBERSHIP_ROLES)
  role!: TenantMembershipRole;
}
