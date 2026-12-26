import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  WORKSPACE_NAME_MAX,
  WORKSPACE_NAME_MIN,
  WORKSPACE_NAME_PATTERN,
} from '../domain/workspace-name';

export class WorkspaceNameDto {
  @ApiProperty({
    minLength: WORKSPACE_NAME_MIN,
    maxLength: WORKSPACE_NAME_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(WORKSPACE_NAME_MIN, WORKSPACE_NAME_MAX)
  @Matches(WORKSPACE_NAME_PATTERN, {
    message: 'name must not contain control characters',
  })
  name!: string;
}

export const WORKSPACE_LIMIT_MAX = 999999;

export class CreateWorkspaceDto extends WorkspaceNameDto {
  @ApiPropertyOptional({
    enum: ['own', 'shared'],
    default: 'own',
    description:
      '`shared` spends the notes of the plan of the workspace you are in',
  })
  @IsOptional()
  @IsIn(['own', 'shared'])
  billing?: 'own' | 'shared';

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: WORKSPACE_LIMIT_MAX,
    description: 'Notes per billing period, only for `shared`; null = no limit',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(WORKSPACE_LIMIT_MAX)
  monthlyLimit?: number | null;
}

export class WorkspaceLimitDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    minimum: 1,
    maximum: WORKSPACE_LIMIT_MAX,
    description: 'Notes per billing period; null removes the limit',
  })
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(WORKSPACE_LIMIT_MAX)
  monthlyLimit!: number | null;
}
