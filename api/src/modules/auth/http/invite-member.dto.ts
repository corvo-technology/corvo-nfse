import {
  TENANT_MEMBERSHIP_ROLES,
  type TenantMembershipRole,
} from '../domain/permission';
import { IsEmail, IsIn, IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class InviteMemberDto {
  @ApiProperty({ example: 'colleague@company.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'Maria Santos' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ enum: TENANT_MEMBERSHIP_ROLES })
  @IsIn(TENANT_MEMBERSHIP_ROLES)
  role!: TenantMembershipRole;
}
