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
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import { applyDecorators } from '@nestjs/common';
import { CursorQuery } from '@/shared/http/pagination';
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
export const WORKSPACE_EXTERNAL_ID_MAX = 100;
/** No control, format, line or paragraph separator characters. */
const PRINTABLE = /^[^\p{C}\p{Zl}\p{Zp}]+$/u;

function ExternalId() {
  return applyDecorators(
    ApiPropertyOptional({
      type: String,
      minLength: 1,
      maxLength: WORKSPACE_EXTERNAL_ID_MAX,
      description:
        'Your own reference for the workspace (printable characters), unique among the workspaces of your plan',
    }),
    ValidateIf((_, value) => value !== undefined),
    ValidateBy({
      name: 'externalId',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          [...value].length <= WORKSPACE_EXTERNAL_ID_MAX &&
          PRINTABLE.test(value),
        defaultMessage: () =>
          `externalId must have 1 to ${WORKSPACE_EXTERNAL_ID_MAX} printable characters`,
      },
    }),
  );
}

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
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: WORKSPACE_LIMIT_MAX,
    description: 'Notes per billing period; absent or null = no limit',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(WORKSPACE_LIMIT_MAX)
  monthlyLimit?: number | null;

  @ExternalId()
  externalId?: string;
}

export class UpdateWorkspaceDto {
  @ApiPropertyOptional({
    minLength: WORKSPACE_NAME_MIN,
    maxLength: WORKSPACE_NAME_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(WORKSPACE_NAME_MIN, WORKSPACE_NAME_MAX)
  @Matches(WORKSPACE_NAME_PATTERN, {
    message: 'name must not contain control characters',
  })
  name?: string;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 1,
    maximum: WORKSPACE_LIMIT_MAX,
    description:
      'Notes per billing period; absent = unchanged, null removes the limit',
  })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  @Max(WORKSPACE_LIMIT_MAX)
  monthlyLimit?: number | null;

  @ExternalId()
  externalId?: string;
}

export class ListWorkspacesQuery extends CursorQuery {
  @ApiPropertyOptional({
    description: 'Only the workspace with this reference',
  })
  @IsOptional()
  @IsString()
  @MaxLength(WORKSPACE_EXTERNAL_ID_MAX)
  externalId?: string;
}
