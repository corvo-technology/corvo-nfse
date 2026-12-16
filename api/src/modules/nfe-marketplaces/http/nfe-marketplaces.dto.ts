import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

const trimmed = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** A marketplace the company sells on, to fill the NF-e intermediary (NT 2020.006). */
export class SaveNfeMarketplaceDto {
  @ApiProperty({ maxLength: 60, example: 'TikTok Shop' })
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @ApiProperty({
    example: '11.222.333/0001-81',
    description: 'CNPJ of the platform; punctuation is accepted.',
  })
  @Transform(trimmed)
  @IsString()
  @MinLength(14)
  @MaxLength(18)
  cnpj!: string;

  @ApiProperty({
    minLength: 2,
    maxLength: 60,
    example: 'minha-loja',
    description: 'Your store id on the platform (idCadIntTran).',
  })
  @Transform(trimmed)
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  storeId!: string;
}
