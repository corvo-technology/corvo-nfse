import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AcceptReferralTermsDto {
  /** The version shown next to the button. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  termsVersion!: string;
}

export class ReferralPixCodeDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  pixKey!: string;
}

export class ReferralPayoutDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  pixKey?: string;

  @IsOptional()
  @IsUUID()
  challengeId?: string;

  @IsOptional()
  @Matches(/^\d{6}$/)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  termsVersion?: string;
}

export class ReferralReasonDto {
  @Transform(trim)
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
