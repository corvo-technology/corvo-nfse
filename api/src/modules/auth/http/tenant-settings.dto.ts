import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, ValidateIf } from 'class-validator';

export class UpdateTenantSettingsDto {
  @ApiPropertyOptional({
    description:
      'Turns the office mode on or off. Turning it on needs the feature to be available on the installation (PROXY_MODE_UNAVAILABLE otherwise); turning it off is refused while companies still issue with an office certificate (PROXY_MODE_IN_USE).',
  })
  @IsOptional()
  @IsBoolean()
  proxyMode?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2',
    description:
      'DPS series new companies start with, a number from 1 to 99999. null goes back to the default (2 in office mode, 1 otherwise).',
  })
  @ValidateIf((_, value) => value !== null)
  @IsOptional()
  @IsString()
  defaultDpsSeries?: string | null;
}

export class TenantSettingsResponseDto {
  @ApiProperty() proxyMode!: boolean;
  @ApiProperty({ type: String, nullable: true }) defaultDpsSeries!:
    string | null;
  @ApiProperty({
    description:
      'The series a new company gets: the explicit one, else the mode default.',
  })
  effectiveDefaultDpsSeries!: string;
  @ApiProperty({
    description:
      'Whether the office mode can be turned on in this installation.',
  })
  proxyModeAvailable!: boolean;
}
