import { Inject, Injectable, Optional } from '@nestjs/common';
import { DateTime } from 'luxon';

import {
  FiscalValidationError,
  FiscalIssue,
} from '@/shared/fiscal/fiscal-validation-error';
import { parseCustomerTaxId } from '@/shared/tax-id';
import { normalizeCep } from '@/shared/fiscal/cep';
import { normalizeUf } from '@/shared/fiscal/uf';
import { toDecimal } from './fiscal/money';
import type { ServiceFiscalInput } from './fiscal/normalized-invoice';
import type { CreateInvoiceDto } from '../http/invoice.dto';
import {
  normalizeForeignCustomer,
  type ForeignCustomer,
} from './foreign-customer';
import {
  missingForeignTradeIssue,
  normalizeForeignTrade,
  type ForeignTrade,
} from './foreign-trade';

export const SCHEDULE_MAX_DAYS = 'SCHEDULE_MAX_DAYS';
const SCHEDULE_ZONE = 'America/Sao_Paulo';
// Scheduled invoices are released at 09:00 São Paulo (12:00 UTC), not at midnight.
const SCHEDULE_RELEASE_HOUR = 9;

/** The competence is a calendar date (stored at UTC midnight): today in São Paulo is still allowed. */
export function isAfterTodayInSaoPaulo(competenceDate: Date): boolean {
  return (
    competenceDate.toISOString().slice(0, 10) >
    (DateTime.now().setZone(SCHEDULE_ZONE).toISODate() ?? '')
  );
}

/** Name used on the invoice when the request carries a customer without a name. */
export const ANONYMOUS_CUSTOMER_NAME = 'Consumidor';

export interface NormalizedCustomerInput {
  name: string;
  /** Absent for anonymous consumers. */
  taxId?: string;
  taxIdKind?: 'CPF' | 'CNPJ';
  email?: string;
  address: {
    street?: string;
    number?: string;
    complement?: string;
    district?: string;
    city?: string;
    state?: string;
    zip?: string;
    /** IBGE code of the customer city (DPS cMun). */
    cityCode?: string;
    municipalityCode?: string;
  };
  /** Present for a customer outside Brazil; `taxId` is then absent. */
  foreign?: ForeignCustomer;
}

export interface NormalizedInvoiceInput {
  /** Null when the request carries no customer — anonymous consumer. */
  customer: NormalizedCustomerInput | null;
  service: {
    code: string;
    municipalityCode: string;
    description?: string;
    fiscal?: ServiceFiscalInput;
    serviceProfileId?: string;
    /** Customer purchase order (DPS `serv/infoCompl/xPed`). */
    purchaseOrder?: string;
    /** Complementary information (DPS `serv/infoCompl/xInfComp`). */
    notes?: string;
    /** Foreign trade data (DPS `serv/comExt`); required for a customer abroad (E0330). */
    foreignTrade?: ForeignTrade;
  };
  amount: number;
  discount?: number;
  /** Issuer-declared deduction from the ISS base. */
  deduction?: number;
  competenceDate: Date;
  scheduledFor?: Date;
  emailSend: boolean;
  companyId: string;
  externalId?: string;
  environment: string;
}

/** XSD RTC v1.01: `xPed` is TSNumeroEndereco (1 to 60) and `xInfComp` is TSDescInfCompl (1 to 2000). */
export const PURCHASE_ORDER_MAX = 60;
export const NOTES_MAX = 2000;

/** Control characters never belong in a fiscal document; notes may keep tab and line breaks. */
function hasControlCharacter(text: string, allowLineBreaks: boolean): boolean {
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code > 0x1f && code !== 0x7f) continue;
    if (allowLineBreaks && (code === 0x09 || code === 0x0a || code === 0x0d))
      continue;
    return true;
  }
  return false;
}

/**
 * Optional free text of the DPS `serv/infoCompl` group. A blank value means "not informed"
 * and is dropped, because the schema refuses an empty element.
 */
function complementaryText(
  field: 'purchaseOrder' | 'notes',
  value: unknown,
  max: number,
  allowLineBreaks: boolean,
  issues: FiscalIssue[],
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    issues.push({
      field,
      code: 'invalid_type',
      message: `${field} must be text`,
    });
    return undefined;
  }
  const text = value.trim();
  if (text === '') return undefined;
  if (text.length > max) {
    issues.push({
      field,
      code: 'too_long',
      message: `${field} must have at most ${max} characters`,
    });
    return undefined;
  }
  if (hasControlCharacter(text, allowLineBreaks)) {
    issues.push({
      field,
      code: 'invalid',
      message: allowLineBreaks
        ? `${field} must not contain control characters`
        : `${field} must be a single line without control characters`,
    });
    return undefined;
  }
  return text;
}

@Injectable()
export class InvoiceDomainService {
  constructor(
    @Optional()
    @Inject(SCHEDULE_MAX_DAYS)
    private readonly scheduleMaxDays: number = 15,
  ) {}
  /**
   * Validates and normalizes raw invoice input.
   * Throws FiscalValidationError with ALL grouped issues if validation fails.
   * Returns NormalizedInvoiceInput ready for Invoice.create().
   *
   * The hash of idempotency is computed on the ORIGINAL request body,
   * not on the normalized values — this is done in InvoiceService.emit()
   * before calling this method.
   */
  normalizeAndValidate(
    dto: Omit<CreateInvoiceDto, 'companyId'> & { companyId: string },
    environment: string,
    defaults: { code?: string; municipalityCode?: string } = {},
  ): NormalizedInvoiceInput {
    const issues: FiscalIssue[] = [];
    if (!dto.service) {
      issues.push({
        field: 'service',
        code: 'required',
        message: 'service is required',
      });
    }

    // ── customer: sem nada ⇒ consumidor anônimo; com qualquer dado ⇒ CPF/CNPJ obrigatório ──
    // A customer abroad has its own rules and replaces the CPF/CNPJ and the Brazilian address.
    const isForeign =
      dto.customer?.foreign !== undefined && dto.customer.foreign !== null;
    const foreign = isForeign
      ? normalizeForeignCustomer(dto.customer!, issues)
      : undefined;
    // E0330: the Sefin rejects a tomador abroad without the foreign trade group.
    const rawForeignTrade = (
      dto.service as { foreignTrade?: unknown } | undefined
    )?.foreignTrade;
    const hasForeignTrade =
      rawForeignTrade !== undefined && rawForeignTrade !== null;
    let foreignTrade: ForeignTrade | undefined;
    if (hasForeignTrade) {
      foreignTrade = normalizeForeignTrade(rawForeignTrade, issues);
    } else if (isForeign) {
      issues.push(missingForeignTradeIssue());
    }
    const rawTaxId = isForeign ? undefined : dto.customer?.taxId?.trim();
    if (!isForeign && !rawTaxId && customerHasContent(dto.customer)) {
      issues.push({
        field: 'customer.taxId',
        code: 'required',
        message:
          'customer.taxId is required when a customer is sent; omit the customer for an anonymous consumer invoice',
      });
    }
    if (rawTaxId) {
      const parsed = parseCustomerTaxId(rawTaxId);
      if (!parsed) {
        issues.push({
          field: 'customer.taxId',
          code: 'invalid_tax_id',
          message: 'customer.taxId must be a valid CPF or CNPJ',
        });
      }
    }

    // ── address: city + state must both be present or both absent ──
    const hasCity = isForeign ? undefined : dto.customer?.address?.city?.trim();
    const hasState = isForeign
      ? undefined
      : dto.customer?.address?.state?.trim();
    if ((hasCity && !hasState) || (!hasCity && hasState)) {
      issues.push({
        field: 'customer.address',
        code: 'incomplete_address',
        message: 'customer.address requires both city and state',
      });
    }
    if (hasState && !normalizeUf(hasState)) {
      issues.push({
        field: 'customer.address.state',
        code: 'invalid_uf',
        message: 'customer.address.state must be a valid UF',
      });
    }

    const code =
      dto.service?.code === undefined ? defaults.code : dto.service.code;
    const municipalityCode =
      dto.service?.municipalityCode === undefined
        ? defaults.municipalityCode
        : dto.service.municipalityCode;
    if (code === undefined) {
      issues.push({
        field: 'service.code',
        code: 'required',
        message:
          'service.code is required when the company has no defaultServiceCode',
      });
    } else if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      issues.push({
        field: 'service.code',
        code: 'invalid_service_code',
        message: 'service.code must be exactly 6 digits',
      });
    }
    if (
      typeof municipalityCode !== 'string' ||
      !/^\d{7}$/.test(municipalityCode)
    ) {
      issues.push({
        field: 'service.municipalityCode',
        code: municipalityCode === undefined ? 'required' : 'invalid_ibge_code',
        message: 'service.municipalityCode must be exactly 7 digits',
      });
    }

    // ── amount: max 2 decimal places, positive, <= 9999999999.99 ──
    if (dto.amount === undefined || dto.amount === null) {
      issues.push({
        field: 'amount',
        code: 'required',
        message: 'amount is required',
      });
    } else {
      const rounded = Math.round(dto.amount * 100) / 100;
      if (rounded !== dto.amount) {
        issues.push({
          field: 'amount',
          code: 'invalid_decimal_places',
          message: 'amount must have at most 2 decimal places',
        });
      }
      if (dto.amount <= 0) {
        issues.push({
          field: 'amount',
          code: 'out_of_range',
          message: 'amount must be positive',
        });
      }
      if (dto.amount > 9999999999.99) {
        issues.push({
          field: 'amount',
          code: 'out_of_range',
          message: 'amount exceeds maximum allowed value',
        });
      }
    }

    // ── discount: optional, >= 0, <= amount, max 2 decimals ──────
    let discount: number | undefined;
    if (dto.discount !== undefined && dto.discount !== null) {
      if (typeof dto.discount !== 'number' || !Number.isFinite(dto.discount)) {
        issues.push({
          field: 'discount',
          code: 'invalid_type',
          message: 'discount must be a number',
        });
      } else {
        const rounded = Math.round(dto.discount * 100) / 100;
        if (rounded !== dto.discount) {
          issues.push({
            field: 'discount',
            code: 'invalid_decimal_places',
            message: 'discount must have at most 2 decimal places',
          });
        }
        if (dto.discount < 0) {
          issues.push({
            field: 'discount',
            code: 'out_of_range',
            message: 'discount must be greater than or equal to zero',
          });
        } else if (
          typeof dto.amount === 'number' &&
          Number.isFinite(dto.amount) &&
          toDecimal(String(dto.discount)).gt(toDecimal(String(dto.amount)))
        ) {
          issues.push({
            field: 'discount',
            code: 'out_of_range',
            message: 'discount cannot exceed the invoice amount',
          });
        }
        discount = rounded;
      }
    }

    // ── deduction: optional, > 0 and < amount - discount, max 2 decimals ──
    // Declared by the issuer. Zero means "no deduction" and is dropped.
    let deduction: number | undefined;
    if (dto.deduction !== undefined && dto.deduction !== null) {
      if (
        typeof dto.deduction !== 'number' ||
        !Number.isFinite(dto.deduction)
      ) {
        issues.push({
          field: 'deduction',
          code: 'invalid_type',
          message: 'deduction must be a number',
        });
      } else {
        const rounded = Math.round(dto.deduction * 100) / 100;
        if (rounded !== dto.deduction) {
          issues.push({
            field: 'deduction',
            code: 'invalid_decimal_places',
            message: 'deduction must have at most 2 decimal places',
          });
        }
        if (dto.deduction < 0) {
          issues.push({
            field: 'deduction',
            code: 'out_of_range',
            message: 'deduction must be greater than or equal to zero',
          });
        } else if (
          dto.deduction > 0 &&
          typeof dto.amount === 'number' &&
          Number.isFinite(dto.amount) &&
          toDecimal(String(dto.deduction)).gte(
            toDecimal(String(dto.amount)).minus(
              toDecimal(String(discount ?? 0)),
            ),
          )
        ) {
          issues.push({
            field: 'deduction',
            code: 'out_of_range',
            message:
              'deduction must be less than the amount minus the discount',
          });
        }
        if (rounded > 0) deduction = rounded;
      }
    }

    // ── complementary info: optional text, never taxes anything ──────────
    const purchaseOrder = complementaryText(
      'purchaseOrder',
      dto.purchaseOrder,
      PURCHASE_ORDER_MAX,
      false,
      issues,
    );
    const notes = complementaryText(
      'notes',
      dto.notes,
      NOTES_MAX,
      true,
      issues,
    );

    // ── competenceDate: immediate or scheduled ───────────────────────────────────
    let competenceDate: Date;
    let scheduledFor: Date | undefined;
    if (!dto.competenceDate) {
      issues.push({
        field: 'competenceDate',
        code: 'required',
        message: 'competenceDate is required',
      });
      competenceDate = new Date();
    } else {
      competenceDate = new Date(dto.competenceDate);
      if (isNaN(competenceDate.getTime())) {
        issues.push({
          field: 'competenceDate',
          code: 'invalid_date',
          message: 'competenceDate must be a valid date',
        });
        competenceDate = new Date();
      } else if (dto.options?.type === 'SCHEDULE') {
        const today = DateTime.now().setZone(SCHEDULE_ZONE).startOf('day');
        const release = DateTime.fromISO(
          competenceDate.toISOString().slice(0, 10),
          {
            zone: SCHEDULE_ZONE,
          },
        ).startOf('day');
        if (release > today.plus({ days: this.scheduleMaxDays })) {
          issues.push({
            field: 'competenceDate',
            code: 'schedule_horizon_exceeded',
            message: `competenceDate cannot be more than ${this.scheduleMaxDays} days ahead`,
          });
        } else if (release > today) {
          scheduledFor = release
            .set({ hour: SCHEDULE_RELEASE_HOUR })
            .toJSDate();
        }
      } else if (isAfterTodayInSaoPaulo(competenceDate)) {
        issues.push({
          field: 'competenceDate',
          code: 'future_date',
          message: 'competenceDate cannot be in the future',
        });
      }
    }

    // ── email: required if email.send === true ─────────────────────
    const emailSend = dto.options?.email?.send ?? dto.email ?? false;
    if (emailSend && !dto.customer?.email?.trim()) {
      issues.push({
        field: 'customer.email',
        code: 'required',
        message:
          'customer.email is required when email notification is enabled',
      });
    }

    if (issues.length > 0) {
      throw new FiscalValidationError(issues);
    }

    // ── Normalize ────────────────────────────────────────────────────
    return {
      companyId: dto.companyId,
      externalId: dto.externalId,
      environment,
      customer: foreign
        ? normalizeForeignCustomerInput(dto.customer!, foreign)
        : normalizeCustomerInput(dto.customer),
      service: {
        code: code!,
        municipalityCode: municipalityCode!,
        description: dto.service.description?.trim(),
        fiscal: dto.service.fiscal,
        serviceProfileId: dto.service.serviceProfileId,
        ...(purchaseOrder !== undefined ? { purchaseOrder } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(foreignTrade !== undefined ? { foreignTrade } : {}),
      },
      amount: Math.round(dto.amount * 100) / 100,
      discount,
      deduction,
      competenceDate,
      scheduledFor,
      emailSend,
    };
  }
}

/** True when the customer carries any data; an empty object counts as no customer. */
function customerHasContent(customer: CreateInvoiceDto['customer']): boolean {
  if (!customer) return false;
  const address = customer.address;
  return (
    Boolean(customer.name?.trim()) ||
    Boolean(customer.taxId?.trim()) ||
    Boolean(customer.email?.trim()) ||
    Boolean(address?.street?.trim()) ||
    Boolean(address?.number?.trim()) ||
    Boolean(address?.district?.trim()) ||
    Boolean(address?.cityCode?.trim()) ||
    Boolean(address?.city?.trim()) ||
    Boolean(address?.state?.trim()) ||
    Boolean(address?.zip?.trim()) ||
    Boolean(address?.country?.trim()) ||
    Boolean(address?.municipalityCode?.trim())
  );
}

/** The address abroad lives in `foreign`; `EX` is the conventional UF of a place outside Brazil. */
function normalizeForeignCustomerInput(
  customer: NonNullable<CreateInvoiceDto['customer']>,
  foreign: ForeignCustomer,
): NormalizedCustomerInput {
  return {
    name: customer.name!.trim(),
    email: customer.email?.trim(),
    address: { city: foreign.city, state: 'EX' },
    foreign,
  };
}

function normalizeCustomerInput(
  customer: CreateInvoiceDto['customer'],
): NormalizedCustomerInput | null {
  if (!customer) {
    return null;
  }
  const address = customer.address;
  const hasContent = customerHasContent(customer);
  if (!hasContent) {
    // Empty `{}` ⇒ consumidor anônimo: sem snapshot de cliente.
    return null;
  }
  const rawTaxId = customer.taxId?.trim();
  // Already validated above; `undefined` only for anonymous consumers.
  const parsedTaxId = rawTaxId ? parseCustomerTaxId(rawTaxId) : undefined;
  const state = address?.state?.trim();
  const city = address?.city?.trim();
  return {
    name: customer.name?.trim() || ANONYMOUS_CUSTOMER_NAME,
    taxId: parsedTaxId?.value,
    taxIdKind: parsedTaxId?.kind,
    email: customer.email?.trim(),
    address: {
      street: address?.street?.trim(),
      number: address?.number?.trim() || undefined,
      complement: address?.complement?.trim() || undefined,
      district: address?.district?.trim() || undefined,
      city: city || undefined,
      state: state ? normalizeUf(state) : undefined,
      zip: address?.zip ? normalizeCep(address.zip) : undefined,
      cityCode: address?.cityCode?.trim() || undefined,
      municipalityCode: address?.municipalityCode?.trim(),
    },
  };
}
