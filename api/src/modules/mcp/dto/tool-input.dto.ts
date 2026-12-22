import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  MAX_DELIVERY_HOURS,
  WEBHOOK_DELIVERY_STATUS_FILTERS,
} from '@/shared/http/webhook-delivery-query';
import {
  CANCELLATION_DESCRIPTION_MAX,
  CANCELLATION_DESCRIPTION_MIN,
  CANCELLATION_REASON_CODES,
  type CancellationReasonCode,
} from '@/modules/invoice/domain/cancellation-reason';

/**
 * MCP tool input DTOs — snake_case wire contract for the NFS-e MCP tools.
 *
 * These mirror the snake_case JSON the MCP client sends. The nfse_issue handler
 * maps them onto the real (camelCase) `CreateInvoiceDto`. Shared by Task 6
 * (nfse_issue) and Task 7 (nfse_query / nfse_list / nfse_download_pdf).
 */

export class AddressInput {
  @IsOptional() @IsString() street?: string;
  @IsOptional() @IsString() @MaxLength(60) number?: string;
  @IsOptional() @IsString() @MaxLength(156) complement?: string | null;
  @IsOptional() @IsString() @MaxLength(60) district?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() @Matches(/^\d{7}$/) city_code?: string;
  @IsOptional() @IsString() state?: string;
  @IsOptional() @IsString() zip?: string;
}

/** A customer outside Brazil. Replaces tax_id (CPF/CNPJ) and address. */
export class ForeignCustomerInput {
  @IsOptional() @IsString() tax_id?: string;
  @IsOptional() @IsIn(['exempt', 'not_required']) no_tax_id_reason?:
    'exempt' | 'not_required';
  @IsString() country!: string;
  @IsString() postal_code!: string;
  @IsString() city!: string;
  @IsString() region!: string;
  @IsString() street!: string;
  @IsString() number!: string;
  @IsString() district!: string;
  @IsOptional() @IsString() complement?: string;
}

/** Foreign trade data of the service (DPS serv/comExt), snake_case. Required with a customer abroad. */
export class ForeignTradeInput {
  @IsOptional() service_mode?: string;
  @IsOptional() relationship?: string;
  @IsOptional() currency?: string;
  @IsOptional() amount_in_currency?: number;
  @IsOptional() support_mechanism_provider?: string;
  @IsOptional() support_mechanism_taker?: string;
  @IsOptional() temporary_goods_movement?: string;
  @IsOptional() import_declaration_number?: string;
  @IsOptional() export_registration_number?: string;
  @IsOptional() invoice_number?: string;
  @IsOptional() exchange_contract_number?: string;
  @IsOptional() send_to_mdic?: string;
  @IsOptional() result_country?: string;
}

export class CustomerInput {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() tax_id?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => AddressInput)
  address?: AddressInput;
  @IsOptional()
  @ValidateNested()
  @Type(() => ForeignCustomerInput)
  foreign?: ForeignCustomerInput;
}

export class ServiceInput {
  @IsString() description!: string;
  @IsNumber() @Min(1) quantity!: number;
  @IsNumber() @Min(0.01) unit_price!: number;
}

export class NfseIssueInput {
  /** Set by the confirmation gate; only read in the live environment. */
  @IsOptional() @IsBoolean() confirm?: boolean;

  /** The issuing company: send its id or its CNPJ. */
  @ValidateIf((o: NfseIssueInput) => !o.company_tax_id)
  @IsUUID()
  company_id?: string;

  @ValidateIf((o: NfseIssueInput) => !o.company_id)
  @IsString()
  @IsNotEmpty()
  company_tax_id?: string;

  /** Optional: omit it for an anonymous consumer invoice. */
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomerInput)
  customer?: CustomerInput;

  /** Simple form: total amount of the service, in BRL. */
  @ValidateIf((o: NfseIssueInput) => o.services === undefined)
  @IsNumber()
  @Min(0.01)
  amount?: number;

  @IsOptional() @IsString() description?: string;

  /** Itemized form: the amount is the sum of quantity x unit_price. */
  @ValidateIf((o: NfseIssueInput) => o.amount === undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => ServiceInput)
  services?: ServiceInput[];

  @IsOptional() @IsNumber() @Min(0) discount?: number;

  @IsOptional() @IsNumber() @Min(0) deduction?: number;

  /** Customer purchase order printed on the invoice (DPS xPed). */
  @IsOptional() @IsString() @MaxLength(60) purchase_order?: string;

  /** Free text printed on the invoice as complementary information (DPS xInfComp). */
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;

  /** Foreign trade data (DPS serv/comExt); required when customer.foreign is sent (E0330). */
  @IsOptional()
  @ValidateNested()
  @Type(() => ForeignTradeInput)
  foreign_trade?: ForeignTradeInput;

  /** YYYY-MM-DD. Defaults to today (America/Sao_Paulo). */
  @IsOptional() @IsDateString() competence_date?: string;

  @IsOptional() @IsIn(['IMMEDIATE', 'SCHEDULE', 'RECURRING']) emission_type?:
    'IMMEDIATE' | 'SCHEDULE' | 'RECURRING';

  /** Required with emission_type RECURRING. */
  @IsOptional() @IsIn(['WEEKLY', 'BIWEEKLY', 'MONTHLY']) recurrence_frequency?:
    'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';

  /** YYYY-MM-DD, last day a recurrence may run. Without it the recurrence runs until paused or cancelled. */
  @IsOptional() @IsDateString() recurrence_ends_on?: string;

  @IsOptional() @IsBoolean() send_email?: boolean;

  // Omitted classification fields inherit the company defaults.
  @IsOptional() @IsString() service_code?: string;
  @IsOptional() @IsString() municipality_code?: string;
  @IsOptional() @IsUUID() service_profile_id?: string;

  @IsOptional() @IsString() external_id?: string;
  @IsOptional() @IsString() idempotency_key?: string;
}

export class CompanyListInput {
  @IsOptional() @IsString() tax_id?: string;
  @IsOptional() @IsIn(['unknown', 'ok', 'problem']) proxy_status?:
    'unknown' | 'ok' | 'problem';
  @IsOptional() @IsNumber() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() cursor?: string;
}

export class CompanyCreateAddressInput {
  @IsOptional() @IsString() street?: string;
  @IsOptional() @IsString() number?: string;
  @IsOptional() @IsString() complement?: string;
  @IsOptional() @IsString() district?: string;
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() state?: string;
  @IsOptional() @IsString() zip?: string;
}

export class CompanyCreateInput {
  @IsString() @IsNotEmpty() legal_name!: string;
  @IsString() @IsNotEmpty() tax_id!: string;
  @IsString()
  @IsIn(['mei', 'simple_national'])
  tax_regime!: string;
  @IsString() @IsNotEmpty() municipality_code!: string;
  @IsOptional() @IsString() trade_name?: string;
  @IsOptional() @IsString() municipal_reg?: string;
  @IsOptional() @IsBoolean() send_municipal_reg?: boolean;
  @IsOptional() @IsString() default_service_code?: string;
  @IsOptional() @IsBoolean() simple_national?: boolean;
  @IsOptional() @IsString() special_regime?: string;
  @IsOptional() @IsString() simples_rate?: string;
  @IsOptional() @IsString() simples_iss_rate?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => CompanyCreateAddressInput)
  address?: CompanyCreateAddressInput;
  @IsOptional() @IsUUID() certificate_id?: string;
}

export class NfseQueryInput {
  @IsString() access_key!: string;
}

export class NfseListInput {
  @IsOptional() @IsString() @MaxLength(255) external_id?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() origin?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(1000) limit?: number;
  @IsOptional() @IsString() cursor?: string;
}

export class WebhookDeliveriesListInput {
  @IsOptional() @IsUUID() invoice_id?: string;
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[a-z][a-z0-9._]*$/)
  event_type?: string;
  @IsOptional() @IsIn(WEBHOOK_DELIVERY_STATUS_FILTERS) status?: string;
  @IsOptional() @IsNumber() @Min(0.01) @Max(MAX_DELIVERY_HOURS) hours?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(1000) limit?: number;
  @IsOptional() @IsString() cursor?: string;
}

export class WebhookDeliveryRetryInput {
  @IsUUID() delivery_id!: string;
}

export class NfseDownloadPdfInput {
  @IsOptional() @IsUUID() invoice_id?: string;
  @IsOptional() @IsString() access_key?: string;
  @IsOptional() @IsBoolean() inline?: boolean;
}

export class NfseGetDownloadUrlInput {
  @IsOptional() @IsUUID() invoice_id?: string;
  @IsOptional() @IsString() access_key?: string;
  @IsIn(['pdf', 'xml']) format!: 'pdf' | 'xml';
}

export class NfseCancelInput {
  @IsUUID() invoice_id!: string;
  @IsIn(CANCELLATION_REASON_CODES) reason!: CancellationReasonCode;
  @IsOptional()
  @IsString()
  @MaxLength(CANCELLATION_DESCRIPTION_MAX)
  description?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export class NfseIssueBatchInput {
  /**
   * Items are NOT nested-validated here: each one is checked on its own by the
   * handler so a bad row is reported in place instead of failing the batch.
   */
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  invoices!: unknown[];
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export class ScheduleListInput {
  @IsOptional()
  @IsIn(['active', 'paused', 'completed', 'cancelled'])
  status?: 'active' | 'paused' | 'completed' | 'cancelled';
  @IsOptional() @IsUUID() company_id?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsNumber() @Min(0) offset?: number;
}

export class ScheduleIdInput {
  @IsUUID() schedule_id!: string;
}

export class ScheduleRunsInput extends ScheduleIdInput {
  @IsOptional() @IsNumber() @Min(1) @Max(200) limit?: number;
  @IsOptional() @IsNumber() @Min(0) offset?: number;
}

export class ScheduleUpdateInput extends ScheduleIdInput {
  /** NF-e schedules only: NF-e fields to change (each one replaces the stored field as a whole). */
  @IsOptional() @IsObject() nfe?: Record<string, unknown>;
  @IsOptional() @IsNumber() @Min(0.01) amount?: number;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsNumber() @Min(0) discount?: number;
  @IsOptional() @IsNumber() @Min(0) deduction?: number;
  /** Purchase order printed on the next notes; an empty text removes it. */
  @IsOptional() @IsString() @MaxLength(60) purchase_order?: string;
  /** Free text printed on the next notes; an empty text removes it. */
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => CustomerInput)
  customer?: CustomerInput;
  @IsOptional() @IsBoolean() send_email?: boolean;
  @IsOptional() @IsString() service_code?: string;
  @IsOptional() @IsString() municipality_code?: string;
  /** YYYY-MM-DD, or null to remove the deadline. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString()
  ends_on?: string | null;
  @IsOptional() @IsIn(['WEEKLY', 'BIWEEKLY', 'MONTHLY']) frequency?:
    'WEEKLY' | 'BIWEEKLY' | 'MONTHLY';
  /** YYYY-MM-DD: moves the date the count of runs starts from. */
  @IsOptional() @IsDateString() first_date?: string;
}

/** The spreadsheet travels as text: csv as is, or an xlsx encoded in base64. Exactly one is required (checked by the handler). */
export class ImportCreateInput {
  @IsOptional() @IsString() content?: string;
  @IsOptional() @IsString() content_base64?: string;
  @IsOptional() @IsString() @MaxLength(255) file_name?: string;
  @IsOptional() @IsUUID() company_id?: string;
}

export class ImportListInput {
  @IsOptional() @IsInt() @Min(1) @Max(20) limit?: number;
}

export class ImportIdInput {
  @IsUUID() import_id!: string;
}

export class ImportEmitInput extends ImportIdInput {
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export class ImportRowsInput extends ImportIdInput {
  @IsOptional()
  @IsIn(['valid', 'invalid', 'queued', 'accepted', 'rejected'])
  status?: 'valid' | 'invalid' | 'queued' | 'accepted' | 'rejected';
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @Matches(/^\d{1,9}$/, { message: 'cursor must be a number' })
  cursor?: string;
  @IsOptional() @IsInt() @Min(1) @Max(200) limit?: number;
}

export class ImportFixRowInput extends ImportIdInput {
  @IsInt() @Min(1) line!: number;
  @IsObject() item!: Record<string, unknown>;
}

export class CustomerListInput {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsNumber() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsNumber() @Min(0) offset?: number;
}

/** A saved customer: by CPF/CNPJ, or by `customer_id` for a customer abroad (it has no CPF/CNPJ). */
export class CustomerDeleteInput {
  @ValidateIf((o: CustomerDeleteInput) => !o.customer_id)
  @IsString()
  @IsNotEmpty()
  tax_id?: string;
  @IsOptional() @IsUUID() customer_id?: string;
}

export class CustomerDeleteConfirmInput extends CustomerDeleteInput {
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export class CustomerAddressInput {
  @IsString() @IsNotEmpty() @MaxLength(60) street!: string;
  @IsString() @IsNotEmpty() @MaxLength(60) number!: string;
  @IsOptional() @IsString() @MaxLength(60) complement?: string | null;
  @IsString() @IsNotEmpty() @MaxLength(60) district!: string;
  @Matches(/^\d{8}$/) zip!: string;
  @Matches(/^\d{7}$/) city_code!: string;
  @IsString() @IsNotEmpty() @MaxLength(60) city!: string;
  @Matches(/^[A-Z]{2}$/) state!: string;
}

export class CustomerUpdateInput extends CustomerDeleteInput {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(300) name?: string;
  /** null removes the saved email. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsEmail()
  email?: string | null;
  /** NF-e recipient address; null removes it. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @ValidateNested()
  @Type(() => CustomerAddressInput)
  address?: CustomerAddressInput | null;
  /** 1 contributor, 2 exempt, 9 non-contributor; null removes it. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn([1, 2, 9])
  ind_ie_dest?: 1 | 2 | 9 | null;
  /** State registration (IE); null removes it. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(20)
  state_registration?: string | null;
}

export class NfseSubstituteInput {
  @IsUUID() invoice_id!: string;
  @IsString()
  @MinLength(CANCELLATION_DESCRIPTION_MIN)
  @MaxLength(CANCELLATION_DESCRIPTION_MAX)
  description!: string;
  @IsOptional() @IsString() service_description?: string;
  @IsOptional() @IsString() @MaxLength(60) purchase_order?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}
