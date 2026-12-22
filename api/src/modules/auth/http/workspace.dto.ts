import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';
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
