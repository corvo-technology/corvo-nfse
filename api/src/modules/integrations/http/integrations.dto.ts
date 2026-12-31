import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { MAX_ISSUE_AFTER_DAYS } from '../domain/integration-rule';
import { ServiceDto } from '@/modules/invoice/http/invoice.dto';

export class CreateConnectionDto {
  @IsString() @IsNotEmpty() @MaxLength(40) provider!: string;
  @IsUUID() companyId!: string;
  @IsOptional() @IsIn(['test', 'live']) environment?: 'test' | 'live';
  @IsObject() credentials!: Record<string, string>;
  @IsOptional() @IsDateString() activeFrom?: string;
  /** `nfse` (service, the default) or `nfe` (product). */
  @IsOptional() @IsIn(['nfse', 'nfe']) noteType?: 'nfse' | 'nfe';
}

export class ConnectionSettingsDto {
  /** Applies to the sales that arrive from now on. */
  @IsOptional() @IsIn(['nfse', 'nfe']) noteType?: 'nfse' | 'nfe';
  /** A saved NF-e marketplace of the company (the intermediary); null removes it. */
  @IsOptional() @IsUUID() marketplaceId?: string | null;
}

export class ProductLinkDto {
  @IsString() @IsNotEmpty() @MaxLength(300) key!: string;
  /** Null goes back to the automatic link by code. */
  @ValidateIf((link: ProductLinkDto) => link.productId !== null)
  @IsUUID()
  productId!: string | null;
}

export class ProductLinksDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ProductLinkDto)
  links!: ProductLinkDto[];
}

export class UpdateCredentialsDto {
  @IsObject() credentials!: Record<string, string>;
}

export class RuleDto {
  @IsOptional() @IsString() @MaxLength(200) externalProductId?: string | null;
  @ValidateNested() @Type(() => ServiceDto) service!: ServiceDto;
  @IsBoolean() sendEmail!: boolean;
  @IsOptional() @IsBoolean() allowAnonymousCustomer?: boolean;
  @IsOptional() @IsBoolean() cancelOnRefund?: boolean;
  /** Days after the payment the invoice goes out; 0 (the default) issues at the payment. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_ISSUE_AFTER_DAYS)
  issueAfterDays?: number;
}

/** One rule per product and a single default rule (the one without a product). */
@ValidatorConstraint({ name: 'uniqueRuleProducts', async: false })
class UniqueRuleProducts implements ValidatorConstraintInterface {
  validate(rules: unknown): boolean {
    if (!Array.isArray(rules)) return true;
    const keys = (rules as RuleDto[]).map((r) => r.externalProductId ?? '');
    return new Set(keys).size === keys.length;
  }
  defaultMessage(_args: ValidationArguments): string {
    return 'Each externalProductId can have only one rule, and only one rule can omit it';
  }
}

export class PutRulesDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => RuleDto)
  @Validate(UniqueRuleProducts)
  rules!: RuleDto[];
}

export class CompleteCustomerDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsString() @IsNotEmpty() taxId!: string;
  @IsOptional() @IsEmail() email?: string;
}

export class SaleAddressDto {
  @IsOptional() @IsString() @MaxLength(255) street?: string;
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{2}$/) state?: string;
  @IsOptional() @IsString() @Matches(/^\d{8}$/) zip?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{2}$/) country?: string;
  @IsOptional() @IsString() @Matches(/^\d{7}$/) municipalityCode?: string;
}

export class SaleCustomerDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsString() @IsNotEmpty() @MaxLength(30) taxId!: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => SaleAddressDto)
  address?: SaleAddressDto;
}

export class SaleServiceDto {
  @IsOptional() @IsString() @Matches(/^\d{6}$/) code?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
}

export class SaleProductAddressDto {
  @IsOptional() @IsString() @MaxLength(60) street?: string;
  @IsOptional() @IsString() @MaxLength(60) number?: string;
  @IsOptional() @IsString() @MaxLength(60) complement?: string;
  @IsOptional() @IsString() @MaxLength(60) district?: string;
  @IsOptional() @IsString() @Matches(/^\d{8}$/) zip?: string;
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{2}$/) state?: string;
  @IsOptional() @IsString() @Matches(/^\d{7}$/) cityCode?: string;
}

export class SaleItemLinkDto {
  /** Position of the item in the sale, from 0. */
  @IsInt() @Min(0) item!: number;
  @IsUUID() productId!: string;
}

const MAX_CENTS = 99_999_999_999;

export class SaleProductDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => SaleProductAddressDto)
  address?: SaleProductAddressDto;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SaleItemLinkDto)
  links?: SaleItemLinkDto[];
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS) discountCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS) freightCents?: number;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_CENTS) otherCents?: number;
  /** What the buyer paid, when the platform's total is not right. */
  @IsOptional() @IsInt() @Min(1) @Max(MAX_CENTS) paidCents?: number;
  @IsOptional() @IsIn([1, 2, 9]) indIeDest?: 1 | 2 | 9;
  @IsOptional() @IsString() @Matches(/^\d{2,14}$/) stateRegistration?: string;
  /** Issue although the note does not add up to what the buyer paid. */
  @IsOptional() @IsBoolean() issueAnyway?: boolean;
  /** False only saves the data: nothing is issued. */
  @IsOptional() @IsBoolean() issue?: boolean;
}

/** Everything is optional: with nothing, the sale is simply tried again. */
export class ResolveOperationDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => SaleCustomerDto)
  customer?: SaleCustomerDto;
  @IsOptional()
  @ValidateNested()
  @Type(() => SaleServiceDto)
  service?: SaleServiceDto;
  @IsOptional() @IsBoolean() sendEmail?: boolean;
  /** Only for a sale that issues a product invoice. */
  @IsOptional()
  @ValidateNested()
  @Type(() => SaleProductDto)
  product?: SaleProductDto;
}

export class IgnoreOperationDto {
  @IsString() @IsNotEmpty() @MaxLength(200) reason!: string;
}
