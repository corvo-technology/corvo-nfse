import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateBy,
} from 'class-validator';
import { brazilianPhone } from '../domain/brazilian-phone';
import {
  ISSUED_DOCUMENTS,
  type IssuedDocument,
  MONTHLY_VOLUMES,
  type MonthlyVolume,
  SERVER_ANSWERS,
  type ServerAnswer,
} from '../domain/implementation-request';

/** No control characters or line separators: these values reach the e-mail subject and headers. */
const ONE_LINE = /^[^\p{Cc}\p{Zl}\p{Zp}]*$/u;
/** Stricter than the RFC on purpose: the address becomes the Reply-To header. */
const PLAIN_ADDRESS = /^[^\s<>(),;:"\\[\]@]+@[^\s<>(),;:"\\[\]@]+$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** An optional field left empty is the same as not sent. */
const trimOptional = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

const IsBrazilianPhone = () =>
  ValidateBy({
    name: 'isBrazilianPhone',
    validator: {
      validate: (value) =>
        typeof value === 'string' && brazilianPhone(value) !== null,
      defaultMessage: () => 'whatsapp must be a Brazilian phone number',
    },
  });

export class ImplementationRequestDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(ONE_LINE)
  name!: string;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  @Matches(ONE_LINE)
  company!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(254)
  @IsEmail()
  @Matches(PLAIN_ADDRESS)
  email!: string;

  @Transform(trimOptional)
  @IsOptional()
  @MaxLength(20)
  @IsBrazilianPhone()
  whatsapp?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(ISSUED_DOCUMENTS, { each: true })
  issues!: IssuedDocument[];

  @IsOptional()
  @IsIn(MONTHLY_VOLUMES)
  volume?: MonthlyVolume;

  @IsOptional()
  @IsIn(SERVER_ANSWERS)
  server?: ServerAnswer;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;
}
