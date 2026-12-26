import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PLATFORM_MCP_CLIENT_ID_PATTERN } from './platform-mcp.constants';

export class PlatformAuthorizeQueryDto {
  /** Clients may send parameters this endpoint does not use (RFC 8707 `resource`, extras). */
  static readonly allowUnknownProperties = true;

  @IsString()
  @Matches(PLATFORM_MCP_CLIENT_ID_PATTERN)
  client_id!: string;

  @IsString()
  @MaxLength(500)
  redirect_uri!: string;

  @IsIn(['code'])
  response_type!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  scope?: string;

  @IsString()
  @MaxLength(200)
  code_challenge!: string;

  @IsIn(['S256'])
  code_challenge_method!: string;

  @IsString()
  @MaxLength(500)
  state!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  resource?: string;
}

/** The authorization request, as the consent screen forwards it. */
export class PlatformConsentRequestDto {
  @IsString()
  @Matches(PLATFORM_MCP_CLIENT_ID_PATTERN)
  client_id!: string;

  @IsString()
  @MaxLength(500)
  redirect_uri!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  scope?: string;

  @IsString()
  @MaxLength(500)
  state!: string;

  @IsString()
  @MaxLength(200)
  code_challenge!: string;

  @IsIn(['S256'])
  code_challenge_method!: string;
}

export class PlatformConsentCodeDto extends PlatformConsentRequestDto {
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  scopes!: string[];
}

export class PlatformConsentDecisionDto extends PlatformConsentRequestDto {
  @IsIn(['allow', 'deny'])
  decision!: 'allow' | 'deny';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  scopes?: string[];

  @IsOptional()
  @IsUUID()
  challenge_id?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/)
  otp_code?: string;
}
