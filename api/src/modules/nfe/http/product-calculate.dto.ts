import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { NumericOption } from '@/shared/http/numeric-option';
import { NfeItemDto } from './nfe.dto';

const REQUIRED = ['ncm', 'cfop', 'quantity', 'unitPrice'] as const;

/**
 * One item of the preview: the item of the emission, but only what the tax needs is required (the
 * code, description and unit may still be unknown while the person is filling the form).
 */
export class CalculateItemDto extends IntersectionType(
  PickType(NfeItemDto, REQUIRED),
  PartialType(OmitType(NfeItemDto, REQUIRED)),
) {
  @ApiPropertyOptional({
    minimum: 0,
    maximum: 8,
    description:
      'Origin of the goods (`orig`). Same as `tax.origin`, which wins when both are sent; left out, the one of the company settings.',
  })
  @IsOptional()
  @NumericOption('origin', [0, 1, 2, 3, 4, 5, 6, 7, 8])
  origin?: number;
}

export class CalculateRecipientDto {
  @ApiPropertyOptional({
    example: 'SP',
    description:
      'UF of the recipient. Accepted so the same body as the emission works; the approximate taxes use the UF of the issuer.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/)
  state?: string;

  @ApiPropertyOptional({
    enum: [1, 2, 9],
    description:
      'Whether the recipient pays ICMS: 1 contributor, 2 exempt, 9 non-contributor. With CSOSN 101 and 9 the answer warns `CSOSN_101_NON_CONTRIBUTOR`.',
  })
  @IsOptional()
  @NumericOption('indIeDest', [1, 2, 9])
  indIeDest?: 1 | 2 | 9;

  // The rest of the emission recipient is accepted and ignored: the preview does not need it, and
  // it is only checked when the note is validated or issued.
  @ApiPropertyOptional({ description: 'Ignored by the preview.' })
  @IsOptional()
  taxId?: string;

  @ApiPropertyOptional({ description: 'Ignored by the preview.' })
  @IsOptional()
  name?: string;

  @ApiPropertyOptional({ description: 'Ignored by the preview.' })
  @IsOptional()
  email?: string | null;

  @ApiPropertyOptional({ description: 'Ignored by the preview.' })
  @IsOptional()
  stateRegistration?: string | null;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Ignored by the preview.',
  })
  @IsOptional()
  @IsObject()
  address?: Record<string, unknown>;
}

/**
 * Body of `POST /v1/invoices/calculate` with `type: "nfe"` or `"nfce"` (the `type` names the route,
 * it is not read here).
 */
export class ProductCalculateDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  companyId!: string;

  @ApiProperty({ type: [CalculateItemDto], minItems: 1, maxItems: 990 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(990)
  @ValidateNested({ each: true })
  @Type(() => CalculateItemDto)
  items!: CalculateItemDto[];

  @ApiPropertyOptional({ type: CalculateRecipientDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CalculateRecipientDto)
  recipient?: CalculateRecipientDto;
}

/** What the documentation shows for the body: the same fields plus the `type` that picks the route. */
export class ProductCalculateRequestDto extends ProductCalculateDto {
  @ApiProperty({ enum: ['nfe', 'nfce'] })
  @IsIn(['nfe', 'nfce'])
  type!: 'nfe' | 'nfce';
}

export class ApproximateTaxesResponseDto {
  @ApiProperty({ example: '1.20', description: 'Federal taxes, BRL.' })
  federal!: string;

  @ApiProperty({ example: '1.80', description: 'State taxes, BRL.' })
  state!: string;

  @ApiProperty({ example: '0.00', description: 'Municipal taxes, BRL.' })
  municipal!: string;

  @ApiProperty({ example: '3.00', description: 'Sum of the three, BRL.' })
  total!: string;

  @ApiProperty({
    example: '30.00',
    description: 'Total over the value of the item, %.',
  })
  percent!: string;

  @ApiProperty({ enum: ['IBPT'] })
  source!: 'IBPT';

  @ApiProperty({ example: '26.2.A', description: 'Version of the IBPT table.' })
  version!: string;
}

export class IcmsSnResponseDto {
  @ApiProperty({ example: '101' })
  csosn!: string;

  @ApiPropertyOptional({
    example: '1.2500',
    description: 'CSOSN 101: credit rate, %.',
  })
  pCredSN?: string;

  @ApiPropertyOptional({
    example: '0.13',
    description: 'CSOSN 101: credit, BRL.',
  })
  vCredICMSSN?: string;
}

export class CalculationWarningDto {
  @ApiProperty({ example: 'IBPT_NCM_NOT_FOUND' })
  code!: string;

  @ApiProperty()
  message!: string;
}

export class ProductCalculationItemDto {
  @ApiProperty({ example: 1 })
  nItem!: number;

  @ApiProperty({
    example: '10.00',
    description: 'Value of the goods (`vProd`), BRL.',
  })
  vProd!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '3.00',
    description:
      'Approximate taxes of the item: the value you sent, or the IBPT total.',
  })
  vTotTrib!: string | null;

  @ApiProperty({ type: IcmsSnResponseDto })
  icmsSn!: IcmsSnResponseDto;

  @ApiProperty({
    type: ApproximateTaxesResponseDto,
    nullable: true,
    description:
      'Null when the IBPT table has no answer for the NCM (see `warnings`).',
  })
  approximateTaxes!: ApproximateTaxesResponseDto | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'IBS/CBS group of the item; null while the NF-e does not require it.',
  })
  ibsCbs!: Record<string, unknown> | null;

  @ApiProperty({ type: [CalculationWarningDto] })
  warnings!: CalculationWarningDto[];
}

export class ProductCalculationTotalsDto {
  @ApiProperty({ example: '10.00' })
  vProd!: string;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '3.00',
    description: 'Sum of the `vTotTrib` of the items.',
  })
  vTotTrib!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: '30.00',
    description: '`vTotTrib` over the value of the items, %.',
  })
  vTotTribPercent!: string | null;

  @ApiProperty({ example: '0.13' })
  vCredICMSSN!: string;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true })
  ibsCbs!: Record<string, unknown> | null;
}

/** `data` of `POST /v1/invoices/calculate` with `type: "nfe"` or `"nfce"`. */
export class ProductCalculationResponseDto {
  @ApiProperty({ type: [ProductCalculationItemDto] })
  items!: ProductCalculationItemDto[];

  @ApiProperty({ type: ProductCalculationTotalsDto })
  totals!: ProductCalculationTotalsDto;

  @ApiProperty({
    type: [CalculationWarningDto],
    description: 'About the whole note (an expired IBPT table...).',
  })
  warnings!: CalculationWarningDto[];
}
