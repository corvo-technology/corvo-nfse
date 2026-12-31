import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { NumericOption } from '@/shared/http/numeric-option';
import { NFE_MOD_FRETE, type NfeModFrete } from '../domain/nfe-input';

const money = { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false };

export class NfeAddressDto {
  @ApiProperty({ maxLength: 60, example: 'Rua das Flores' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  street!: string;

  @ApiProperty({ maxLength: 60, example: '10' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  number!: string;

  @ApiPropertyOptional({ maxLength: 60, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  complement?: string | null;

  @ApiProperty({ maxLength: 60, example: 'Centro' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  district!: string;

  @ApiProperty({ example: '01001000', description: 'CEP, 8 digits.' })
  @IsString()
  @Matches(/^\d{5}-?\d{3}$/)
  zip!: string;

  @ApiProperty({ example: '3550308', description: 'IBGE code, 7 digits.' })
  @IsString()
  @Matches(/^\d{7}$/)
  cityCode!: string;

  @ApiProperty({ maxLength: 60, example: 'São Paulo' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  city!: string;

  @ApiProperty({ example: 'SP', minLength: 2, maxLength: 2 })
  @IsString()
  @Matches(/^[A-Za-z]{2}$/)
  state!: string;
}

export class NfeRecipientDto {
  @ApiProperty({
    example: '123.456.789-09',
    description: 'CPF or CNPJ (the alphanumeric CNPJ is accepted).',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(18)
  taxId!: string;

  @ApiProperty({ maxLength: 60, example: 'Maria da Silva' })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  name!: string;

  @ApiProperty({
    enum: [1, 2, 9],
    description:
      '1 contributor (needs `stateRegistration`), 2 exempt, 9 non-contributor.',
  })
  @NumericOption('indIeDest', [1, 2, 9])
  indIeDest!: 1 | 2 | 9;

  @ApiPropertyOptional({ nullable: true, maxLength: 18 })
  @IsOptional()
  @IsString()
  @MaxLength(18)
  stateRegistration?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 60 })
  @IsOptional()
  @IsEmail()
  @MaxLength(60)
  email?: string | null;

  @ApiProperty({ type: NfeAddressDto })
  @IsObject()
  @ValidateNested()
  @Type(() => NfeAddressDto)
  address!: NfeAddressDto;
}

export class NfeItemTaxDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 8 })
  @IsOptional()
  @NumericOption('origin', [0, 1, 2, 3, 4, 5, 6, 7, 8])
  origin?: number;

  @ApiPropertyOptional({
    enum: ['102', '101', '400', '500'],
    description:
      'Simples Nacional CSOSN. 101 gives the credit (needs the `pCredSN` of the company settings or of this item); 500 is ICMS charged before by substitution.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{3}$/)
  csosn?: string;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    description:
      'CSOSN 101: rate of the credit in percent (up to 4 decimals). Left out, the one of the company settings is used.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  pCredSN?: number;

  @ApiPropertyOptional({
    description:
      'CSOSN 101: value of the credit (`vCredICMSSN`), up to 2 decimals. Left out, it is the value of the item times `pCredSN`.',
  })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  vCredICMSSN?: number;

  @ApiPropertyOptional({
    description:
      'CSOSN 500, informational: base of the ICMS-ST withheld before. Send it with `pST` and `vICMSSTRet`.',
  })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  vBCSTRet?: number;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    description:
      'CSOSN 500, informational: ICMS-ST rate in percent (up to 4 decimals).',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  pST?: number;

  @ApiPropertyOptional({
    description: 'CSOSN 500, informational: ICMS of the substitute.',
  })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  vICMSSubstituto?: number;

  @ApiPropertyOptional({
    description: 'CSOSN 500, informational: ICMS-ST withheld before.',
  })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  vICMSSTRet?: number;

  @ApiPropertyOptional({ example: '49' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}$/)
  pisCst?: string;

  @ApiPropertyOptional({ example: '49' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}$/)
  cofinsCst?: string;
}

export class NfeItemDto {
  @ApiProperty({ maxLength: 60, example: 'SKU1' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  code!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'GTIN, or leave out for "SEM GTIN".',
  })
  @IsOptional()
  @IsString()
  @Matches(/^(\d{8}|\d{12}|\d{13}|\d{14})$/)
  gtin?: string | null;

  @ApiProperty({ minLength: 1, maxLength: 120 })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  description!: string;

  @ApiProperty({ example: '61091000', description: 'NCM, 8 digits.' })
  @IsString()
  @MaxLength(20)
  ncm!: string;

  @ApiPropertyOptional({ nullable: true, example: '2806400' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{7}$/)
  cest?: string | null;

  @ApiProperty({ example: '5102', description: 'CFOP, 4 digits.' })
  @IsString()
  @MaxLength(20)
  cfop!: string;

  @ApiProperty({ maxLength: 6, example: 'UN' })
  @IsString()
  @MinLength(1)
  @MaxLength(6)
  unit!: string;

  @ApiProperty({ description: 'Up to 4 decimals.', example: 2 })
  @IsNumber({ maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false })
  @Min(0.0001)
  @Max(99999999999)
  quantity!: number;

  @ApiProperty({ description: 'Up to 10 decimals.', example: 10 })
  @IsNumber({ maxDecimalPlaces: 10, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(99999999999)
  unitPrice!: number;

  @ApiPropertyOptional({ description: 'Up to 2 decimals.' })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  discount?: number;

  @ApiPropertyOptional({ description: 'Up to 2 decimals.' })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  freight?: number;

  @ApiPropertyOptional({ description: 'Up to 2 decimals.' })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  insurance?: number;

  @ApiPropertyOptional({ description: 'Up to 2 decimals.' })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  other?: number;

  @ApiPropertyOptional({
    description:
      'Approximate value of the taxes of the item (Lei 12.741/2012), up to 2 decimals. Left out, Corvo fills it from the IBPT table (by NCM and the UF of the issuer); what you send wins. If the table or the NCM is missing, vTotTrib stays out and the answer warns `IBPT_TABLE_UNAVAILABLE` or `IBPT_NCM_NOT_FOUND`.',
  })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  vTotTrib?: number;

  @ApiPropertyOptional({
    type: NfeItemTaxDto,
    description:
      'Left out, the Simples defaults of the company apply (ICMSSN102, PIS/COFINS CST 49).',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => NfeItemTaxDto)
  tax?: NfeItemTaxDto;
}

/** The `card` group: cards, PIX and other electronic payments (NF-e and NFC-e). */
export class NfceCardDto {
  @ApiPropertyOptional({
    enum: [1, 2],
    default: 2,
    description:
      '1 payment integrated with the sales system (needs `cnpj` and `cAut`), 2 not integrated.',
  })
  @IsOptional()
  @NumericOption('tpIntegra', [1, 2])
  tpIntegra?: 1 | 2;

  @ApiPropertyOptional({ description: 'CNPJ of the payment institution.' })
  @IsOptional()
  @IsString()
  @MaxLength(18)
  cnpj?: string;

  @ApiPropertyOptional({
    example: '01',
    description: 'Card brand, 2 digits (table of the NT).',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}$/)
  tBand?: string;

  @ApiPropertyOptional({ description: 'Authorization number.' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  cAut?: string;
}

export class NfePaymentDto {
  @ApiProperty({
    example: '17',
    description: 'Payment means (tPag), 2 digits.',
  })
  @IsString()
  @Matches(/^\d{2}$/)
  tPag!: string;

  @ApiProperty({ description: 'Up to 2 decimals.', example: 20 })
  @IsNumber(money)
  @Min(0)
  amount!: number;

  @ApiPropertyOptional({
    minLength: 2,
    maxLength: 60,
    description:
      'Description of the payment means (`xPag`), only with `tPag` 99 (other), which the SEFAZ requires it for (rejection 441).',
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  description?: string;

  @ApiPropertyOptional({
    type: NfceCardDto,
    description:
      'Cards, PIX and other electronic payments. The SEFAZ requires it with `tPag` 03, 04 and 17 (rejection 391): left out, Corvo sends `tpIntegra` 2 (not integrated).',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => NfceCardDto)
  card?: NfceCardDto;
}

/** The platform of a marketplace sale (`infIntermed`, NT 2020.006). */
export class NfeIntermediaryDto {
  @ApiProperty({
    example: '00.000.000/0001-91',
    description: 'CNPJ of the platform (marketplace) where the sale was made.',
  })
  @IsString()
  @MinLength(14)
  @MaxLength(18)
  cnpj!: string;

  @ApiProperty({
    minLength: 2,
    maxLength: 60,
    example: 'minhaloja',
    description:
      '`idCadIntTran`: the name or id of the seller registered on the platform.',
  })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  id!: string;
}

/** Body of `POST /v1/invoices/validate` (and, later, `POST /v1/invoices` (`type: "nfe"`)). */
export class NfeRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  companyId!: string;

  @ApiPropertyOptional({
    maxLength: 60,
    description: 'Defaults to the one of the company.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  natOp?: string;

  @ApiPropertyOptional({ enum: [1], default: 1 })
  @IsOptional()
  @NumericOption('finNfe', [1, 2, 3, 4])
  finNfe?: number;

  @ApiPropertyOptional({
    enum: [1, 2],
    default: 1,
    description: 'DANFE layout: 1 portrait, 2 landscape.',
  })
  @IsOptional()
  @NumericOption('tpImp', [1, 2])
  tpImp?: number;

  @ApiPropertyOptional({
    enum: [1, 2, 3, 4, 5, 9],
    description:
      'Buyer presence (`indPres`): 1 in person, 2 internet, 3 phone, 4 delivery, 5 in person outside the store, 9 other non-presential. Defaults to 2 with an `intermediary`, else 1. A non-presential sale (2, 3, 4, 9) carries `indIntermed`: 1 with an `intermediary`, else 0 (own site or channel). `indPres` 0 (NF-e that is not a sale, such as an adjustment) is not supported.',
  })
  @IsOptional()
  @NumericOption('indPres', [1, 2, 3, 4, 5, 9])
  indPres?: number;

  @ApiPropertyOptional({
    type: NfeIntermediaryDto,
    nullable: true,
    description:
      'Sale made on a third-party platform (marketplace such as TikTok Shop): `indIntermed` 1 and `infIntermed` with the CNPJ of the platform and the id of the seller there. Not with `indPres` 5 (rule B25c-20).',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => NfeIntermediaryDto)
  intermediary?: NfeIntermediaryDto | null;

  @ApiPropertyOptional({
    enum: NFE_MOD_FRETE,
    description:
      'Freight mode (`modFrete`): 0 contracted by the sender (CIF), 1 by the recipient (FOB), 2 by third parties, 3 own transport of the sender, 4 own transport of the recipient, 9 no transport. Left out: 0 when the items charge freight, else 9.',
  })
  @IsOptional()
  @NumericOption('modFrete', NFE_MOD_FRETE)
  modFrete?: NfeModFrete;

  @ApiProperty({ type: NfeRecipientDto })
  @IsObject()
  @ValidateNested()
  @Type(() => NfeRecipientDto)
  recipient!: NfeRecipientDto;

  @ApiProperty({ type: [NfeItemDto], minItems: 1, maxItems: 990 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(990)
  @ValidateNested({ each: true })
  @Type(() => NfeItemDto)
  items!: NfeItemDto[];

  @ApiProperty({ type: [NfePaymentDto], minItems: 1, maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => NfePaymentDto)
  payments!: NfePaymentDto[];

  @ApiPropertyOptional({ description: 'Change (vTroco), up to 2 decimals.' })
  @IsOptional()
  @IsNumber(money)
  @Min(0)
  change?: number;

  @ApiPropertyOptional({ maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  additionalInfo?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Send the XML and the DANFE to the e-mail of the recipient once the NF-e is authorized. Only when the recipient has an e-mail; never in the dry-run.',
  })
  @IsOptional()
  @IsBoolean()
  sendEmail?: boolean;
}
