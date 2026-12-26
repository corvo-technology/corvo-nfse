import { IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UploadCertificateDto {
  @IsString()
  @MaxLength(100)
  password!: string;
}

export class CertificateResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The company the certificate was uploaded for; null for an office (proxy) certificate shared by several companies.',
  })
  companyId!: string | null;

  @ApiProperty({
    enum: ['company', 'proxy'],
    description:
      "'company': the company's own certificate. 'proxy': an office certificate shared by several companies.",
  })
  purpose!: 'company' | 'proxy';

  @ApiProperty()
  serialNumber!: string;

  @ApiProperty()
  issuer!: string;

  @ApiProperty()
  subject!: string;

  @ApiProperty()
  fingerprint!: string;

  @ApiPropertyOptional()
  validFrom?: Date;

  @ApiPropertyOptional()
  validUntil?: Date;

  @ApiProperty()
  status!: string;

  @ApiPropertyOptional()
  createdAt?: Date;
}

export class ProxyCertificateResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['proxy'] }) purpose!: 'proxy';
  @ApiProperty({ enum: ['active', 'expired', 'revoked'] }) status!: string;
  @ApiProperty() serialNumber!: string;
  @ApiProperty() issuer!: string;
  @ApiProperty() validFrom!: Date;
  @ApiProperty() validUntil!: Date;
  @ApiProperty({
    description: 'Name of the certificate holder (never the tax id).',
  })
  holderName!: string;
  @ApiProperty({ enum: ['cpf', 'cnpj', 'unknown'] }) holderKind!: string;
  @ApiProperty({ description: 'Companies issuing with this certificate.' })
  companiesCount!: number;
  @ApiProperty() createdAt!: Date;
}

export class ReplaceProxyCertificateResponseDto extends ProxyCertificateResponseDto {
  @ApiProperty({ description: 'Companies moved to the new certificate.' })
  movedCompanies!: number;
  @ApiProperty({
    description:
      'True when the new certificate belongs to a different holder than the old one.',
  })
  holderChanged!: boolean;
}
