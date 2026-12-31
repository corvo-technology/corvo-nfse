import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { CursorQuery } from '@/shared/http/pagination';
import {
  USAGE_ENTRY_FILTERS,
  type UsageEntryFilter,
} from '../domain/usage-entries';

const PAID_PLANS = ['solo', 'equipe', 'empresa', 'escala'] as const;

export class PayerDto {
  @IsString() @MaxLength(120) name!: string;
  @IsString() @MaxLength(20) taxID!: string;
  @IsOptional() @IsString() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
}

/** Plan or avulso notes, paid with Pix (Woovi) or card (Stripe). */
export class CheckoutDto {
  @ApiPropertyOptional({ enum: ['plan', 'avulso'], default: 'plan' })
  @IsOptional()
  @IsIn(['plan', 'avulso'])
  kind?: 'plan' | 'avulso';

  @ApiPropertyOptional({ enum: PAID_PLANS })
  @IsOptional()
  @IsIn(PAID_PLANS)
  plan_slug?: (typeof PAID_PLANS)[number];

  @ApiPropertyOptional({ enum: ['monthly', 'annual'], default: 'monthly' })
  @IsOptional()
  @IsIn(['monthly', 'annual'])
  cycle?: 'monthly' | 'annual';

  @ApiPropertyOptional({ description: 'Notes to buy (avulso), minimum 3' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  units?: number;

  @ApiPropertyOptional({ enum: ['pix', 'card'], default: 'card' })
  @IsOptional()
  @IsIn(['pix', 'card'])
  method?: 'pix' | 'card';

  @ApiPropertyOptional({
    description:
      'Payer data: required for monthly Pix (name, taxID, email, phone) and for a Pix avulso purchase (name and taxID, the CPF or CNPJ that receives the invoice)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PayerDto)
  customer?: PayerDto;
}
export class ChangePlanDto {
  @ApiProperty({ enum: ['free', ...PAID_PLANS] })
  @IsIn(['free', ...PAID_PLANS])
  plan_slug!: string;
}
export class PaymentStatusParams {
  @IsUUID() paymentId!: string;
}
export class CheckoutSessionParams {
  @IsString() @MaxLength(255) sessionId!: string;
}

export class UsageEntriesDto extends CursorQuery {
  /** Month in America/Sao_Paulo, `YYYY-MM`. */
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/)
  month!: string;

  @IsOptional()
  @IsIn(USAGE_ENTRY_FILTERS)
  kind?: UsageEntryFilter;
}
