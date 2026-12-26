import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CursorQuery } from '@/shared/http/pagination';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { ProxyStatus, TaxRegime } from '../domain/company';
import {
  SPECIAL_TAX_REGIME_CODES,
  TAX_REGIME_KINDS,
} from '../domain/fiscal-profile';
import type {
  IssTaxation,
  OperationNature,
  WithholdingPolicy,
} from '../domain/service-tax-profile';

/**
 * Company DTOs — HTTP layer.
 * Structural validation only (required fields, types, lengths).
 * Fiscal validation is handled by CompanyDomainService.validateAndNormalizeCreate/Update().
 */
const TAX_REGIMES: TaxRegime[] = [
  'MEI',
  'Simples Nacional',
  'Lucro Presumido',
  'Lucro Real',
];

const SPECIAL_TAX_REGIME_DESCRIPTION =
  'Special tax regime (regEspTrib, RTC v1.01): 0 Nenhum, 1 Ato Cooperado, ' +
  '2 Estimativa, 3 Microempresa Municipal, 4 Notário ou Registrador, ' +
  '5 Profissional Autônomo, 6 Sociedade de Profissionais.';

export class AddressDto {
  @IsOptional() @IsString() @MaxLength(200) street?: string;
  @IsOptional() @IsString() @MaxLength(20) number?: string;
  @IsOptional() @IsString() @MaxLength(100) complement?: string;
  @IsOptional() @IsString() @MaxLength(100) district?: string;
  @IsOptional() @IsString() @MaxLength(100) city?: string;
  @IsOptional() @IsString() @MaxLength(2) state?: string;
  @IsOptional() @IsString() @MaxLength(10) zip?: string;
}

export class CreateCompanyDto {
  @IsString() @MaxLength(200) legalName!: string;
  @IsOptional() @IsString() @MaxLength(200) tradeName?: string;
  @IsString() taxId!: string; // validated by CompanyDomainService
  @IsOptional() @IsString() municipalReg?: string | null; // null = do not set, '' = error
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({
    description:
      'Send the municipal registration in the DPS. Default false: the Receita rejects it (E0120) when the city has no complementary data for the company.',
  })
  sendMunicipalReg?: boolean;
  @ApiProperty({
    example: '3550308',
    description: 'Required IBGE municipality code (7 digits) in test and live.',
  })
  @IsString()
  @MaxLength(7)
  municipalityCode!: string;
  @ValidateIf((_object, value) => value !== undefined)
  @ApiPropertyOptional({
    type: String,
    example: '010101',
    description:
      'Default national service classification (cTribNac, 6 digits).',
  })
  @IsString()
  @MaxLength(6)
  defaultServiceCode?: string;
  @IsString() @IsIn(TAX_REGIMES) taxRegime!: TaxRegime;
  @IsOptional() @IsBoolean() simpleNational?: boolean;
  @IsOptional()
  @ValidateIf((_object, value) => value !== '')
  @IsIn(SPECIAL_TAX_REGIME_CODES)
  @ApiPropertyOptional({
    type: String,
    enum: SPECIAL_TAX_REGIME_CODES,
    description: `${SPECIAL_TAX_REGIME_DESCRIPTION} Empty string clears it.`,
  })
  specialRegime?: string;
  @ApiPropertyOptional({
    type: String,
    example: '6.54',
    description:
      'Simples Nacional only: effective total rate (%) of your DAS, sent in the invoice as pTotTribSN. Required for Simples Nacional; ignored for MEI.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  simplesRate?: string;
  @ApiPropertyOptional({
    type: String,
    example: '2.01',
    description:
      'Simples Nacional only: effective ISS rate (%) of your bracket. Only needed when a customer withholds ISS. Ignored for MEI.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  simplesIssRate?: string;
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    example: '2024-03-15',
    description:
      'Date the CNPJ opened. In the year it opened, the MEI yearly limit is proportional to the months open (the opening month counts in full). Filled from the public CNPJ registry when omitted.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  openingDate?: string;
  @IsOptional() @ValidateNested() @Type(() => AddressDto) address?: AddressDto;
  @ApiPropertyOptional({
    type: String,
    example: '2',
    description:
      'DPS series the company starts with, a number from 1 to 99999. Omitted: the workspace default (2 in office mode, 1 otherwise).',
  })
  @IsOptional()
  @IsString()
  dpsSeries?: string;
}

export class UpdateCompanyDto {
  @IsOptional() @IsString() @MaxLength(200) legalName?: string;
  @IsOptional() @IsString() @MaxLength(200) tradeName?: string;
  @ApiPropertyOptional({
    description:
      'The CNPJ cannot be changed. Sending the current CNPJ is accepted and ignored; any other value returns 422.',
  })
  @IsOptional()
  @IsString()
  taxId?: string; // validated by CompanyDomainService
  @IsOptional() @IsString() municipalReg?: string | null; // null = clear, '' = error
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({
    description: 'Send the municipal registration in the DPS.',
  })
  sendMunicipalReg?: boolean;
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxLength(7)
  municipalityCode?: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '010101',
    description:
      'Default cTribNac. Null removes the default; omission preserves it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  defaultServiceCode?: string | null;
  @IsOptional() @IsString() @IsIn(TAX_REGIMES) taxRegime?: TaxRegime;
  @IsOptional() @IsBoolean() simpleNational?: boolean;
  @IsOptional()
  @ValidateIf((_object, value) => value !== '')
  @IsIn(SPECIAL_TAX_REGIME_CODES)
  @ApiPropertyOptional({
    type: String,
    enum: SPECIAL_TAX_REGIME_CODES,
    description: `${SPECIAL_TAX_REGIME_DESCRIPTION} Empty string clears it.`,
  })
  specialRegime?: string;
  @ApiPropertyOptional({
    type: String,
    example: '6.54',
    description:
      'Simples Nacional only: effective total rate (%) of your DAS, sent in the invoice as pTotTribSN. Required for Simples Nacional; ignored for MEI.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  simplesRate?: string;
  @ApiPropertyOptional({
    type: String,
    example: '2.01',
    description:
      'Simples Nacional only: effective ISS rate (%) of your bracket. Only needed when a customer withholds ISS. Ignored for MEI.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  simplesIssRate?: string | null;
  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2024-03-15',
    description:
      'Date the CNPJ opened (YYYY-MM-DD). In the year it opened, the MEI yearly limit is proportional to the months open. Null removes it (the full limit is used).',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  openingDate?: string | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => AddressDto)
  address?: AddressDto | null; // null = clear address
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The certificate the company issues with, from the workspace (an office certificate or its own). Null detaches the company. Needs the permission to view certificates as well.',
  })
  @IsOptional()
  @IsUUID()
  certificateId?: string | null;
}

export class CompanyBatchItemDto {
  @ApiProperty({
    example: '11222333000181',
    description: 'CNPJ of the company, with or without punctuation.',
  })
  @IsString()
  @MaxLength(18)
  cnpj!: string;

  @ApiPropertyOptional({
    enum: TAX_REGIMES,
    description:
      'Tax regime. Omitted: taken from the public CNPJ registry (MEI or Simples Nacional); when the registry does not say, the row fails with REGIME_REQUIRED.',
  })
  @IsOptional()
  @IsIn(TAX_REGIMES)
  regime?: TaxRegime;

  @ApiPropertyOptional({
    type: String,
    example: '6.54',
    description:
      'Simples Nacional only: effective total rate (%) of the DAS. A Simples Nacional row without it fails with SIMPLES_RATE_REQUIRED.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  aliquota?: string;
}

export class CreateCompaniesBatchDto {
  @ApiProperty({
    type: [CompanyBatchItemDto],
    maxItems: 100,
    description:
      'Companies to register, at most 100 per call. The public registration data comes from the CNPJ registry.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CompanyBatchItemDto)
  items!: CompanyBatchItemDto[];

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'Office (proxy) certificate every company in the call will issue with. Needs the office mode on and the permission to view certificates.',
  })
  @IsOptional()
  @IsUUID()
  certificateId?: string;
}

export class ListCompaniesQuery extends CursorQuery {
  @ApiPropertyOptional({
    enum: ['unknown', 'ok', 'problem'],
    description:
      'Only companies with this power-of-attorney status (office mode): ok, problem (the government refused the office) or unknown (not tried yet).',
  })
  @IsOptional()
  @IsIn(['unknown', 'ok', 'problem'])
  proxyStatus?: ProxyStatus;
}

export class UpsertFiscalProfileDto {
  @ApiProperty({
    enum: TAX_REGIME_KINDS,
    description: 'Tax regime for the new validity period.',
  })
  @IsIn(TAX_REGIME_KINDS)
  taxRegime!: (typeof TAX_REGIME_KINDS)[number];

  @IsOptional() @IsBoolean() simpleNational?: boolean;
  @IsOptional()
  @IsIn(SPECIAL_TAX_REGIME_CODES)
  @ApiPropertyOptional({
    type: String,
    enum: SPECIAL_TAX_REGIME_CODES,
    nullable: true,
    description: `${SPECIAL_TAX_REGIME_DESCRIPTION} Null means none.`,
  })
  specialTaxRegime?: string | null;
  @IsOptional() @IsBoolean() ibsCbsRegularOption?: boolean;
  @IsOptional() @IsDateString() ibsCbsRegularFrom?: string | null;

  @ApiPropertyOptional({
    enum: ['SN', 'ISS_MUNICIPAL'],
    example: 'SN',
    description:
      'How a ME/EPP apportions federal and municipal taxes (DPS regApTribSN). SN (1): everything in the DAS. ISS_MUNICIPAL (2): above the ISS sublimit, the ISS follows the municipal rate, so the service tax profile needs issRate. REGULAR (3) is refused. Omit it for MEI.',
  })
  @IsOptional()
  @IsIn(['SN', 'ISS_MUNICIPAL', 'REGULAR'])
  simplesApuracao?: 'SN' | 'ISS_MUNICIPAL' | 'REGULAR' | null;

  @ApiPropertyOptional({
    type: String,
    example: '2027-01-01',
    description:
      'Start of the validity period (inclusive). Defaults to today. May be earlier than the whole history, to cover competences before the company was registered.',
  })
  @IsOptional()
  @IsDateString()
  validFrom?: string;

  @ApiPropertyOptional({
    description:
      'When true the new validity period is recorded as approved by the acting user.',
  })
  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}

const OPERATION_NATURES: OperationNature[] = [
  'SERVICE',
  'GOODS',
  'MIXED',
  'PARTNER_SALON',
];
const ISS_TAXATIONS: IssTaxation[] = ['NORMAL', 'FIXED', 'EXEMPT'];
const WITHHOLDING_POLICIES: WithholdingPolicy[] = [
  'UNKNOWN',
  'NONE_CONFIRMED',
  'CONFIGURED',
];

/** Known withholding rate keys; unknown keys are rejected as unknown_field. */
class WithholdingRatesDto {
  @IsOptional() @IsString() @MaxLength(10) irrf?: string;
  @IsOptional() @IsString() @MaxLength(10) pis?: string;
  @IsOptional() @IsString() @MaxLength(10) cofins?: string;
  @IsOptional() @IsString() @MaxLength(10) csll?: string;
  @IsOptional() @IsString() @MaxLength(10) inss?: string;
}

class ApproximateTaxRatesDto {
  @IsString() @MaxLength(10) federal!: string;
  @IsOptional() @IsString() @MaxLength(10) state?: string;
  @IsString() @MaxLength(10) municipal!: string;
}

export class CreateServiceTaxProfileDto {
  @IsString() @MaxLength(120) name!: string;

  @ApiProperty({
    type: String,
    example: '010101',
    description: 'National service classification (cTribNac, 6 digits).',
  })
  @Matches(/^\d{6}$/)
  serviceCode!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Municipal tax code (cTribMun) sent in the DPS. It must be registered for the municipality, or the Receita refuses the note (E0314).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  municipalServiceCode?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'NBS code (9 digits).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(9)
  nbsCode?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'IBS/CBS CST (3 digits). Send CST, `classCode` and `operationIndicator` together or leave all three empty; otherwise 422 (`incomplete_classification`).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  cst?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'cClassTrib (6 digits). Goes together with `cst` and `operationIndicator`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  classCode?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'cIndOp (6 digits). Goes together with `cst` and `classCode`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  operationIndicator?: string | null;
  @IsOptional() @IsIn(OPERATION_NATURES) operationNature?: OperationNature;
  @IsOptional()
  @IsArray()
  @IsIn(TAX_REGIME_KINDS, { each: true })
  regimeApplicability?: (typeof TAX_REGIME_KINDS)[number][];
  @IsOptional()
  @IsString()
  @MaxLength(7)
  incidenceMunicipalityCode?: string | null;
  @IsOptional() @IsIn(ISS_TAXATIONS) issTaxation?: IssTaxation | null;
  @IsOptional() @IsString() @MaxLength(10) issRate?: string | null;
  @IsOptional() @IsBoolean() issWithholdingDefault?: boolean;
  @IsOptional()
  @IsIn(WITHHOLDING_POLICIES)
  withholdingPolicy?: WithholdingPolicy;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => WithholdingRatesDto)
  withholdingRates?: Record<string, string>;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'PIS/Cofins CST sent in the DPS with zeroed amounts: 04, 06, 07, 08, 09, 49 or 99.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  pisCofinsCst?: string | null;
  @ApiPropertyOptional({
    type: () => ApproximateTaxRatesDto,
    nullable: true,
    description:
      'Approximate tax load in percent (Lei 12.741/2012, e.g. IBPT). When set, the note carries the amounts per level (`vTotTrib`) instead of `simplesRate`.',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ApproximateTaxRatesDto)
  approximateTaxRates?: ApproximateTaxRatesDto | null;

  @ApiProperty({ type: String, example: '2027-01-01' })
  @IsDateString()
  effectiveFrom!: string;

  @IsOptional() @IsDateString() effectiveUntil?: string | null;
  @IsOptional() @IsString() @MaxLength(30) classificationSource?: string;
  @IsOptional() @IsString() @MaxLength(40) catalogVersion?: string | null;
}

export class UpdateServiceTaxProfileDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @Matches(/^\d{6}$/) serviceCode?: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Municipal tax code (cTribMun) sent in the DPS. It must be registered for the municipality, or the Receita refuses the note (E0314).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  municipalServiceCode?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'NBS code (9 digits).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(9)
  nbsCode?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'IBS/CBS CST (3 digits). Send CST, `classCode` and `operationIndicator` together or leave all three empty; otherwise 422 (`incomplete_classification`).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  cst?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'cClassTrib (6 digits). Goes together with `cst` and `operationIndicator`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  classCode?: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'cIndOp (6 digits). Goes together with `cst` and `classCode`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6)
  operationIndicator?: string | null;
  @IsOptional() @IsIn(OPERATION_NATURES) operationNature?: OperationNature;
  @IsOptional()
  @IsArray()
  @IsIn(TAX_REGIME_KINDS, { each: true })
  regimeApplicability?: (typeof TAX_REGIME_KINDS)[number][];
  @IsOptional()
  @IsString()
  @MaxLength(7)
  incidenceMunicipalityCode?: string | null;
  @IsOptional() @IsIn(ISS_TAXATIONS) issTaxation?: IssTaxation | null;
  @IsOptional() @IsString() @MaxLength(10) issRate?: string | null;
  @IsOptional() @IsBoolean() issWithholdingDefault?: boolean;
  @IsOptional()
  @IsIn(WITHHOLDING_POLICIES)
  withholdingPolicy?: WithholdingPolicy;
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => WithholdingRatesDto)
  withholdingRates?: Record<string, string>;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'PIS/Cofins CST sent in the DPS with zeroed amounts: 04, 06, 07, 08, 09, 49 or 99.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  pisCofinsCst?: string | null;
  @ApiPropertyOptional({
    type: () => ApproximateTaxRatesDto,
    nullable: true,
    description:
      'Approximate tax load in percent (Lei 12.741/2012, e.g. IBPT). When set, the note carries the amounts per level (`vTotTrib`) instead of `simplesRate`.',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ApproximateTaxRatesDto)
  approximateTaxRates?: ApproximateTaxRatesDto | null;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveUntil?: string | null;
  @IsOptional() @IsString() @MaxLength(30) classificationSource?: string;
  @IsOptional() @IsString() @MaxLength(40) catalogVersion?: string | null;
}

export class ListServiceTaxProfilesQuery {
  @ApiPropertyOptional({
    type: String,
    example: '2027-01-01',
    description: 'List profiles effective on this date. Defaults to today.',
  })
  @IsOptional()
  @IsDateString()
  date?: string;
}
