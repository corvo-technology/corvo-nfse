import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { CursorQuery } from '@/shared/http/pagination';
import {
  PRODUCT_BATCH_MAX_ITEMS,
  PRODUCT_DESCRIPTION_MAX,
} from '../application/service-favorites.service';

const trimmed = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

type Body = CreateServiceFavoriteDto;
const isService = (o: Body) => o.kind !== 'product';
const isProduct = (o: Body) => o.kind === 'product';
/** A product field that was sent (null or left out is fine). */
const sentOnProduct = (o: Body, value: unknown) =>
  isProduct(o) && value !== undefined && value !== null;

export { PRODUCT_DESCRIPTION_MAX };

const CFOP_INTERSTATE = /^6\d{3}$/;
const CSOSN = ['102', '101', '400', '500'];
/** Sent at all: null is refused by the next validators. */
const sent = (_o: unknown, value: unknown) => value !== undefined;

/** A favorite service (default) or a favorite product (`kind: "product"`). */
export class CreateServiceFavoriteDto {
  @ApiPropertyOptional({
    enum: ['service', 'product'],
    default: 'service',
    description:
      'A `service` (fills the NFS-e) or a `product` (fills the NF-e and NFC-e items). A product with the description of a saved one updates it: a field left out keeps the saved value and null clears it.',
  })
  @IsOptional()
  @IsIn(['service', 'product'])
  kind?: 'service' | 'product';

  @ApiPropertyOptional({
    maxLength: 80,
    example: 'Mensalidade',
    description:
      'Short name. Required for a service; a product uses its description.',
  })
  @ValidateIf(isService)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  label?: string;

  @ApiProperty({
    maxLength: 2000,
    description: `Service description, or the product name (up to ${PRODUCT_DESCRIPTION_MAX} characters).`,
  })
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description!: string;

  @ApiPropertyOptional({
    example: '010101',
    description: 'cTribNac, 6 digits. Required for a service.',
  })
  @ValidateIf(isService)
  @Matches(/^\d{6}$/)
  serviceCode?: string;

  @ApiPropertyOptional({
    type: 'integer',
    format: 'int64',
    minimum: 1,
    nullable: true,
    description: 'Service: default amount in cents.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  amountCents?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '3550308',
    description: 'Service: place of service (7 digits).',
  })
  @IsOptional()
  @Matches(/^\d{7}$/)
  municipalityCode?: string | null;

  @ApiPropertyOptional({
    maxLength: 60,
    description: 'Product: your own product code.',
  })
  @ValidateIf(sentOnProduct)
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  code?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Product: barcode, 8 to 14 digits.',
  })
  @ValidateIf(sentOnProduct)
  @Matches(/^\d{8}$|^\d{12,14}$/)
  gtin?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '61091000',
    description: 'Product: NCM, 8 digits. Needed to issue a note with it.',
  })
  @ValidateIf(sentOnProduct)
  @Matches(/^\d{8}$/)
  ncm?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Product: CEST, 7 digits.',
  })
  @ValidateIf(sentOnProduct)
  @Matches(/^\d{7}$/)
  cest?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '5102' })
  @ValidateIf(sentOnProduct)
  @Matches(/^\d{4}$/)
  cfop?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '6102',
    description:
      'Product: CFOP used when the buyer is in another state (4 digits, starts with 6). `cfop` stays the one for the company state.',
  })
  @ValidateIf(sentOnProduct)
  @Matches(CFOP_INTERSTATE)
  cfopInterstate?: string | null;

  @ApiPropertyOptional({ maxLength: 6, example: 'UN' })
  @ValidateIf(sentOnProduct)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(6)
  unit?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 49.9,
    description:
      'Product: price of one unit, in reais. Needed to issue a note with it.',
  })
  @ValidateIf(sentOnProduct)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99999999999)
  unitPrice?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['102', '101', '400', '500'],
    description: 'Product: CSOSN. Leave out to follow the company.',
  })
  @ValidateIf(sentOnProduct)
  @IsIn(['102', '101', '400', '500'])
  csosn?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 8 })
  @ValidateIf(sentOnProduct)
  @IsInt()
  @Min(0)
  @Max(8)
  origin?: number | null;
}

/** Partial change of a saved favorite: a field left out is kept, null clears an optional one. */
export class UpdateServiceFavoriteDto {
  @ApiPropertyOptional({ maxLength: 80, description: 'Service only.' })
  @ValidateIf(sent)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  label?: string;

  @ApiPropertyOptional({
    maxLength: 2000,
    description: `Service description, or the product name (up to ${PRODUCT_DESCRIPTION_MAX} characters).`,
  })
  @ValidateIf(sent)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ description: 'Service only: cTribNac, 6 digits.' })
  @ValidateIf(sent)
  @Matches(/^\d{6}$/)
  serviceCode?: string;

  @ApiPropertyOptional({
    type: 'integer',
    format: 'int64',
    minimum: 1,
    nullable: true,
    description: 'Service only: default amount in cents.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  amountCents?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Service only: place of service (7 digits).',
  })
  @IsOptional()
  @Matches(/^\d{7}$/)
  municipalityCode?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 60,
    description: 'Product: your own code, unique in the company.',
  })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  code?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Product: barcode, 8 to 14 digits.',
  })
  @IsOptional()
  @Matches(/^\d{8}$|^\d{12,14}$/)
  gtin?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Product: NCM, 8 digits.',
  })
  @IsOptional()
  @Matches(/^\d{8}$/)
  ncm?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Product: CEST, 7 digits.',
  })
  @IsOptional()
  @Matches(/^\d{7}$/)
  cest?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '5102',
    description: 'Product: CFOP for a buyer in the company state.',
  })
  @IsOptional()
  @Matches(/^\d{4}$/)
  cfop?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '6102',
    description: 'Product: CFOP for a buyer in another state (starts with 6).',
  })
  @IsOptional()
  @Matches(CFOP_INTERSTATE)
  cfopInterstate?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 6,
    description: 'Product: unit; null goes back to UN.',
  })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(6)
  unit?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Product: price of one unit, in reais.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99999999999)
  unitPrice?: number | null;

  @ApiPropertyOptional({ nullable: true, enum: CSOSN })
  @IsOptional()
  @IsIn(CSOSN)
  csosn?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 8 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(8)
  origin?: number | null;
}

/**
 * One product of a batch. A field left out keeps the value of the saved product; null clears an
 * optional one.
 */
export class ProductBatchItemDto {
  @ApiPropertyOptional({ enum: ['product'] })
  @IsOptional()
  @IsIn(['product'])
  kind?: 'product';

  @ApiProperty({ maxLength: PRODUCT_DESCRIPTION_MAX })
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(PRODUCT_DESCRIPTION_MAX)
  description!: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '61091000',
    description: 'NCM, 8 digits.',
  })
  @IsOptional()
  @Matches(/^\d{8}$/)
  ncm?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 49.9,
    description: 'Price of one unit, in reais.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99999999999)
  unitPrice?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 60,
    description: 'Your own code. Used to find the saved product.',
  })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(60)
  code?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{8}$|^\d{12,14}$/)
  gtin?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Matches(/^\d{7}$/)
  cest?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '5102' })
  @IsOptional()
  @Matches(/^\d{4}$/)
  cfop?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '6102' })
  @IsOptional()
  @Matches(CFOP_INTERSTATE)
  cfopInterstate?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 6, example: 'UN' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(6)
  unit?: string | null;

  @ApiPropertyOptional({ nullable: true, enum: CSOSN })
  @IsOptional()
  @IsIn(CSOSN)
  csosn?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 8 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(8)
  origin?: number | null;
}

export class CreateProductsBatchDto {
  @ApiProperty({
    type: () => [ProductBatchItemDto],
    minItems: 1,
    maxItems: PRODUCT_BATCH_MAX_ITEMS,
    description:
      'Each item is checked on its own and answered in `results`; a bad one does not stop the others.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRODUCT_BATCH_MAX_ITEMS)
  items!: unknown[];
}

export class ListServiceFavoritesQuery extends CursorQuery {
  /** The route always ignored other query parameters; it keeps doing so. */
  static readonly allowUnknownProperties = true;

  @ApiPropertyOptional({ enum: ['service', 'product'] })
  @IsOptional()
  @IsIn(['service', 'product'])
  kind?: 'service' | 'product';

  @ApiPropertyOptional({
    maxLength: 60,
    description: 'Products only: exact code, any case.',
  })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  code?: string;
}
