import {
  IsIn,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';

export class DeletionCodeDto {
  @IsIn(['workspace', 'account'])
  target!: 'workspace' | 'account';
}

export class ConfirmDeletionDto {
  /** The name of the current workspace, as the person typed it. */
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsUUID()
  challengeId!: string;

  @IsString()
  @Length(4, 10)
  @Matches(/^\d+$/)
  code!: string;
}
