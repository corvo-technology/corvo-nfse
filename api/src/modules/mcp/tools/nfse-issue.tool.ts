import { HttpException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { EmissionRouterService } from '@/modules/invoice-schedule/application/emission-router.service';
import type {
  CreateInvoiceDto,
  ForeignTradeDto,
  InvoiceCustomerAddressDto,
} from '@/modules/invoice/http/invoice.dto';
import {
  MDIC_OPTIONS,
  RELATIONSHIPS,
  SERVICE_MODES,
  SUPPORT_MECHANISMS_PROVIDER,
  SUPPORT_MECHANISMS_TAKER,
  TEMPORARY_GOODS_MOVEMENTS,
} from '@/modules/invoice/domain/foreign-trade';
import { IS_SELF_HOSTED } from '@/shared/deployment-mode';
import { AddressInput, NfseIssueInput } from '../dto/tool-input.dto';
import { invalidInput } from './tool-input-errors';
import { NFE_PROPERTY, TYPE_PROPERTY } from './nfe.tools';
import { McpToolError } from './tool-error';
import {
  CONFIRMATION_PROPERTIES,
  LIVE_CONFIRM_NOTE,
  type PreviewResult,
} from './confirmation';
import { previewNfse, type PreviewCompanies } from './emission-preview';

const codes = (options: Record<string, string>) =>
  Object.entries(options)
    .map(([code, label]) => `${code} = ${label}`)
    .join('; ');

/**
 * Foreign trade data (DPS serv/comExt). Required with customer.foreign: the Sefin rejects a
 * customer abroad without it (E0330). All codes are the official ones, sent as text.
 */
export const FOREIGN_TRADE_PROPERTY = {
  type: 'object',
  description:
    'Foreign trade data (DPS serv/comExt). REQUIRED when customer.foreign is sent, otherwise the Sefin rejects the invoice with E0330 (the API answers 422 before queueing). Ask the user for each choice: there is no default.',
  properties: {
    service_mode: {
      type: 'string',
      enum: Object.keys(SERVICE_MODES),
      description: `Service mode (mdPrestacao). ${codes(SERVICE_MODES)}. 5 only exists in the NT 009 layout.`,
    },
    relationship: {
      type: 'string',
      enum: Object.keys(RELATIONSHIPS),
      description: `Relationship between provider and customer (vincPrest). ${codes(RELATIONSHIPS)}.`,
    },
    currency: {
      type: 'string',
      pattern: '^\\d{3}$',
      description:
        'Currency (tpMoeda): 3 numeric code of the Banco Central do Brasil table. 220 = USD, 978 = EUR, 540 = GBP.',
    },
    amount_in_currency: {
      type: 'number',
      description:
        'Value of the service in that currency, at most 2 decimals (vServMoeda; vFatura in NT 009).',
    },
    support_mechanism_provider: {
      type: 'string',
      enum: Object.keys(SUPPORT_MECHANISMS_PROVIDER),
      description: `Support mechanism used by the provider (mecAFComexP). ${codes(SUPPORT_MECHANISMS_PROVIDER)}.`,
    },
    support_mechanism_taker: {
      type: 'string',
      enum: Object.keys(SUPPORT_MECHANISMS_TAKER),
      description: `Support mechanism used by the customer (mecAFComexT). ${codes(SUPPORT_MECHANISMS_TAKER)}.`,
    },
    temporary_goods_movement: {
      type: 'string',
      enum: Object.keys(TEMPORARY_GOODS_MOVEMENTS),
      description: `Link to a temporary movement of goods (movTempBens). ${codes(TEMPORARY_GOODS_MOVEMENTS)}.`,
    },
    import_declaration_number: {
      type: 'string',
      maxLength: 15,
      description:
        'Import declaration number (nDI; nDUIMP in NT 009). Required when temporary_goods_movement is 2; not allowed when it is 1.',
    },
    export_registration_number: {
      type: 'string',
      maxLength: 14,
      description:
        'Export registration number (nRE; nDUE in NT 009). Required when temporary_goods_movement is 3; not allowed when it is 1.',
    },
    invoice_number: {
      type: 'string',
      description:
        'Invoice or document number that proves the transaction (nFatura, 1 to 20 numbers). NT 009 layout only.',
    },
    exchange_contract_number: {
      type: 'string',
      description:
        'Exchange contract number (nContCambio, 1 to 20 numbers). NT 009 layout only.',
    },
    send_to_mdic: {
      type: 'string',
      enum: Object.keys(MDIC_OPTIONS),
      description: `Share the invoice with the MDIC (mdic). ${codes(MDIC_OPTIONS)}. 0 when omitted.`,
    },
    result_country: {
      type: 'string',
      description:
        'Country where the result of the service happened (cPaisResult), ISO 3166-1 alpha-2. Only for the export scenarios where the Sefin requires it (E0590).',
    },
  },
  required: [
    'service_mode',
    'relationship',
    'currency',
    'amount_in_currency',
    'support_mechanism_provider',
    'support_mechanism_taker',
    'temporary_goods_movement',
  ],
} as const;

/** The tool block (snake_case) as the REST intake takes it (camelCase). */
export function toForeignTrade(
  input: NfseIssueInput['foreign_trade'],
): ForeignTradeDto | undefined {
  if (!input) return undefined;
  return {
    serviceMode: input.service_mode as string,
    relationship: input.relationship as string,
    currency: input.currency as string,
    amountInCurrency: input.amount_in_currency as number,
    supportMechanismProvider: input.support_mechanism_provider as string,
    supportMechanismTaker: input.support_mechanism_taker as string,
    temporaryGoodsMovement: input.temporary_goods_movement as string,
    importDeclarationNumber: input.import_declaration_number,
    exportRegistrationNumber: input.export_registration_number,
    invoiceNumber: input.invoice_number,
    exchangeContractNumber: input.exchange_contract_number,
    sendToMdic: input.send_to_mdic,
    resultCountry: input.result_country,
  };
}

/** Per-invoice fields, shared with nfse_issue_batch items. */
export const NFSE_ISSUE_PROPERTIES = {
  company_tax_id: {
    type: 'string',
    description:
      'CNPJ of the issuing company (punctuation optional). Alternative to company_id.',
  },
  company_id: {
    type: 'string',
    description:
      'UUID of the issuing company (see company_list). Wins over company_tax_id when both are sent.',
  },
  amount: {
    type: 'number',
    description:
      'Total value of the service in BRL. Use this or services, not both.',
  },
  description: {
    type: 'string',
    description:
      'Optional service description (used with amount). When omitted, the name of the service code is used.',
  },
  services: {
    type: 'array',
    description:
      'Itemized alternative to amount: the total is the sum of quantity x unit_price.',
    items: {
      type: 'object',
      properties: {
        description: { type: 'string' },
        quantity: { type: 'number' },
        unit_price: { type: 'number' },
      },
      required: ['description', 'quantity', 'unit_price'],
    },
  },
  customer: {
    type: 'object',
    description:
      'Tomador. Optional: omit it for an invoice without tomador. When sent with any data, tax_id (CPF or CNPJ) is required.',
    properties: {
      name: { type: 'string' },
      tax_id: {
        type: 'string',
        description: 'CPF or CNPJ of the customer',
      },
      email: { type: 'string' },
      foreign: {
        type: 'object',
        description:
          'Customer outside Brazil. Replaces tax_id and address; name is then required. It does not declare a service export.',
        properties: {
          tax_id: {
            type: 'string',
            description: "Tax id in the customer's country",
          },
          no_tax_id_reason: {
            type: 'string',
            enum: ['exempt', 'not_required'],
            description: 'Only when the customer has no tax id',
          },
          country: {
            type: 'string',
            description: 'ISO 3166-1 alpha-2 code, other than BR',
          },
          postal_code: { type: 'string' },
          city: { type: 'string' },
          region: { type: 'string', description: 'State, province or region' },
          street: { type: 'string' },
          number: { type: 'string' },
          district: { type: 'string' },
          complement: { type: 'string' },
        },
        required: [
          'country',
          'postal_code',
          'city',
          'region',
          'street',
          'number',
          'district',
        ],
      },
      address: {
        type: 'object',
        properties: {
          street: { type: 'string' },
          number: {
            type: 'string',
            maxLength: 60,
            description: 'Street number. Required when the ISS is withheld.',
          },
          complement: { type: ['string', 'null'], maxLength: 156 },
          district: {
            type: 'string',
            maxLength: 60,
            description: 'District. Required when the ISS is withheld.',
          },
          city: { type: 'string' },
          city_code: {
            type: 'string',
            pattern: '^\\d{7}$',
            description:
              'IBGE code of the customer city, 7 digits. Required when the ISS is withheld.',
          },
          state: { type: 'string' },
          zip: { type: 'string' },
        },
        description:
          'Customer address. With ISS withheld (E0237) send street, number, district, city_code, state and zip: the full address goes in the DPS.',
      },
    },
  },
  discount: {
    type: 'number',
    description: 'Unconditional discount in BRL (>= 0, at most the amount).',
  },
  deduction: {
    type: 'number',
    description:
      'Deduction from the ISS tax base in BRL, declared by the issuer (> 0 and less than amount minus discount). The issuer is responsible for the declared value; Corvo does not check whether the deduction is allowed.',
  },
  purchase_order: {
    type: 'string',
    maxLength: 60,
    description:
      'Purchase order, service order or project number the customer asked to see on the invoice. Does not change any tax.',
  },
  notes: {
    type: 'string',
    maxLength: 2000,
    description:
      'Free text printed on the invoice as complementary information. Does not change any tax.',
  },
  foreign_trade: FOREIGN_TRADE_PROPERTY,
  competence_date: {
    type: 'string',
    description:
      'YYYY-MM-DD. Defaults to today (America/Sao_Paulo). With emission_type SCHEDULE or RECURRING it is required and is the date of the first run (from tomorrow on).',
  },
  emission_type: {
    type: 'string',
    enum: ['IMMEDIATE', 'SCHEDULE', 'RECURRING'],
    description:
      'IMMEDIATE (default) issues now. SCHEDULE issues once on competence_date; RECURRING issues repeatedly starting on competence_date (needs recurrence_frequency). Both create a schedule and return its id: runs happen at 09:00 America/Sao_Paulo on business days, a weekend date runs on Monday, and each note takes the competence of the day it runs. Manage schedules with the schedule_* tools.',
  },
  recurrence_frequency: {
    type: 'string',
    enum: ['WEEKLY', 'BIWEEKLY', 'MONTHLY'],
    description: 'Required with emission_type RECURRING.',
  },
  recurrence_ends_on: {
    type: 'string',
    description:
      'YYYY-MM-DD, optional. Last day the recurrence may run. Without it, it runs until paused or cancelled.',
  },
  send_email: {
    type: 'boolean',
    description: 'Email the authorized invoice to the customer.',
  },
  service_code: {
    type: 'string',
    description:
      'Optional national service code (6 digits). Inherits company.defaultServiceCode when omitted, then 100901 (LC 116 item 10.09).',
  },
  municipality_code: {
    type: 'string',
    description:
      'Optional IBGE place of service (7 digits). Inherits company.municipalityCode when omitted.',
  },
  service_profile_id: {
    type: 'string',
    description: 'Optional service tax profile id (UUID).',
  },
  external_id: {
    type: 'string',
    description: 'Your own reference for this invoice.',
  },
  idempotency_key: {
    type: 'string',
    description:
      'Repeat the same key to avoid issuing twice. In a live connection, when left out, one is derived from the confirmation_token.',
  },
} as const;

export const NFSE_ISSUE_TOOL = {
  name: 'nfse_issue',
  description:
    'Emit a new NFS-e (Nota Fiscal de Serviços Eletrônica). Identify the issuing company with company_tax_id (its CNPJ) or company_id; call company_list if you do not know it. ' +
    'Minimal call: company_tax_id + amount. The customer is optional (omit it for an anonymous consumer invoice), and the competence date, service code and municipality default to today and to the company settings. ' +
    'Returns immediately with the queued status; use nfse_query to follow it. With emission_type SCHEDULE or RECURRING nothing is issued yet: it returns the schedule (schedule_id) instead. If it fails for lack of credits, check credits_balance and then credits_purchase. ' +
    'A customer with a CPF/CNPJ needs a name (customer.name) unless that CPF/CNPJ was saved on an earlier note (name and address are then filled from it); otherwise 422 customer.name. A customer abroad (customer.foreign) also needs foreign_trade (comércio exterior): without it the Sefin rejects with E0330 and the call answers 422. A service profile (service_profile_id) needs CST, cClassTrib and cIndOp together or all three empty, else 422. For a MEI company the response may carry warnings about the yearly MEI cap; the note is issued anyway (see mei_limit_get). ' +
    'With type "nfe" it emits an NF-e (goods, model 55; test or live; 422 NFE_PRODUCTION_DISABLED if the installation switched production off) instead: send company_id, the nfe object and an idempotency_key (required in a test connection); run nfe_validate first; follow it with nfse_get and type "nfe". An NF-e can also be scheduled: with emission_type SCHEDULE or RECURRING (and competence_date, recurrence_frequency like an NFS-e) the nfe object is checked now and stored as it is; each run issues it on its day, with the items and prices as they were saved (Corvo does not control stock). It returns schedule_id; manage it with the schedule_* tools. With type "nfce" it emits a NFC-e (sale to the consumer, model 65; same production rule): same fields, the NFC-e body goes in the nfe object (no natOp; the consumer CPF is optional; it cannot be scheduled: it is a sale at the counter); run nfe_validate with type "nfce" first; follow it with nfse_get and type "nfce".' +
    LIVE_CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      type: TYPE_PROPERTY,
      nfe: NFE_PROPERTY,
      ...NFSE_ISSUE_PROPERTIES,
      ...CONFIRMATION_PROPERTIES,
    },
    required: [],
  },
} as const;

const SAO_PAULO_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
});

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

export function toCustomer(customer: NfseIssueInput['customer']) {
  if (!customer) return undefined;
  const { name, tax_id, email, address, foreign } = customer;
  if (!name && !tax_id && !email && !address && !foreign) return undefined;
  return {
    taxId: tax_id,
    name,
    email,
    foreign: foreign
      ? {
          taxId: foreign.tax_id,
          noTaxIdReason: foreign.no_tax_id_reason,
          country: foreign.country,
          postalCode: foreign.postal_code,
          city: foreign.city,
          region: foreign.region,
          street: foreign.street,
          number: foreign.number,
          district: foreign.district,
          complement: foreign.complement,
        }
      : undefined,
    address: toInvoiceAddress(address),
  };
}

/** The customer address of the tools (snake_case) as the REST intake takes it (camelCase). */
export function toInvoiceAddress(
  address: AddressInput | undefined,
): InvoiceCustomerAddressDto | undefined {
  if (!address) return undefined;
  return {
    street: address.street,
    number: address.number,
    complement: address.complement,
    district: address.district,
    city: address.city,
    cityCode: address.city_code,
    state: address.state,
    zip: address.zip,
  };
}

function serviceAmount(params: NfseIssueInput): number {
  if (params.amount !== undefined && params.services !== undefined) {
    throw new McpToolError(
      'Invalid input: send either amount or services, not both',
    );
  }
  if (params.services) {
    return roundCents(
      params.services.reduce((sum, s) => sum + s.quantity * s.unit_price, 0),
    );
  }
  return roundCents(params.amount as number);
}

function serviceDescription(params: NfseIssueInput): string | undefined {
  return params.services
    ? params.services.map((s) => s.description).join('; ')
    : params.description;
}

/**
 * Maps one snake_case tool input onto the real `CreateInvoiceDto`.
 * Throws an `Invalid input: ...` Error for problems class-validator cannot see.
 */
export function toCreateInvoiceDto(params: NfseIssueInput): CreateInvoiceDto {
  const customer = toCustomer(params.customer);
  // A customer abroad has no CPF/CNPJ; the invoice validation checks its own fields.
  if (customer && !customer.foreign && !customer.taxId?.trim()) {
    throw new McpToolError(
      'Invalid input: customer.tax_id: required when a customer is sent; omit customer to issue without a tomador',
    );
  }

  const scheduling =
    params.emission_type === 'SCHEDULE' || params.emission_type === 'RECURRING';
  if (scheduling && !params.competence_date)
    throw new McpToolError(
      'Invalid input: competence_date: required with SCHEDULE or RECURRING (the date of the first run, from tomorrow on)',
    );
  if (params.emission_type === 'RECURRING' && !params.recurrence_frequency)
    throw new McpToolError(
      'Invalid input: recurrence_frequency: required when emission_type is RECURRING',
    );
  if (
    params.emission_type !== 'RECURRING' &&
    (params.recurrence_frequency || params.recurrence_ends_on)
  )
    throw new McpToolError(
      'Invalid input: recurrence_frequency and recurrence_ends_on are only allowed when emission_type is RECURRING',
    );
  const recurrence = params.recurrence_frequency
    ? {
        frequency: params.recurrence_frequency,
        endsOn: params.recurrence_ends_on,
      }
    : undefined;

  // Map snake_case MCP input → the real camelCase CreateInvoiceDto.
  return {
    companyId: params.company_id,
    companyTaxId: params.company_tax_id,
    externalId: params.external_id,
    customer,
    service: {
      // Omitted fiscal fields are resolved from the scoped company by InvoiceService.
      code: params.service_code,
      municipalityCode: params.municipality_code,
      description: serviceDescription(params),
      serviceProfileId: params.service_profile_id,
      foreignTrade: toForeignTrade(params.foreign_trade),
    },
    amount: serviceAmount(params),
    discount: params.discount,
    deduction: params.deduction,
    purchaseOrder: params.purchase_order,
    notes: params.notes,
    competenceDate: params.competence_date ?? SAO_PAULO_DATE.format(new Date()),
    options:
      params.emission_type ||
      params.send_email !== undefined ||
      recurrence !== undefined
        ? {
            type: params.emission_type,
            recurrence,
            email:
              params.send_email === undefined
                ? undefined
                : { send: params.send_email },
          }
        : undefined,
  };
}

export type NfseIssueResult =
  | {
      invoice_id: string;
      access_key: string;
      status: string;
      /** MEI yearly limit would be passed with this note; it is issued anyway. */
      warnings?: { code: string; message: string }[];
    }
  | {
      schedule_id: string;
      kind: string;
      frequency: string | null;
      status: string;
      next_run_on: string | null;
      ends_on: string | null;
    };

const OUT_OF_CREDITS_CODES = new Set([
  'ERROR_INSUFFICIENT_CREDITS',
  'ERROR_QUOTA_EXCEEDED',
]);
const OUT_OF_CREDITS_ERRORS = new Set([
  'InsufficientCreditsError',
  'QuotaExceededError',
]);
const BUY_CREDITS_HINT =
  ' Sem créditos: use credits_purchase para gerar uma cobrança (Pix ou cartão) e payment_status para acompanhar.';

function isOutOfCredits(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (OUT_OF_CREDITS_ERRORS.has(error.name)) return true;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && OUT_OF_CREDITS_CODES.has(code)) return true;
  if (error instanceof HttpException) {
    const body = error.getResponse();
    const bodyCode =
      typeof body === 'object' && body !== null
        ? (body as { code?: unknown }).code
        : undefined;
    return typeof bodyCode === 'string' && OUT_OF_CREDITS_CODES.has(bodyCode);
  }
  return false;
}

/** When credits run out, tell the agent how to buy more (not offered when self-hosted). */
export function withBuyCreditsHint(error: unknown): unknown {
  if (IS_SELF_HOSTED || !isOutOfCredits(error)) return error;
  return new McpToolError(`${(error as Error).message}${BUY_CREDITS_HINT}`, {
    cause: error,
  });
}

export function createNfseIssueHandler(
  emitter: Pick<EmissionRouterService, 'emit' | 'preview'>,
  companies: PreviewCompanies,
) {
  return async function nfseIssueHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<NfseIssueResult | PreviewResult<object>> {
    const params = plainToInstance(
      NfseIssueInput,
      rawParams as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const dto = toCreateInvoiceDto(params);

    if (executionEnvironment(ctx) === 'live' && params.confirm !== true)
      return previewNfse(emitter, companies, dto, ctx, params.idempotency_key);

    let emitted: Awaited<ReturnType<typeof emitter.emit>>;
    try {
      emitted = await emitter.emit(
        dto,
        ctx.tenantId,
        ctx,
        params.idempotency_key,
      );
    } catch (error) {
      throw withBuyCreditsHint(error);
    }
    if (emitted.kind === 'schedule') {
      const schedule = emitted.schedule.props;
      return {
        schedule_id: schedule.id,
        kind: schedule.kind,
        frequency: schedule.frequency,
        status: schedule.status,
        next_run_on: schedule.nextRunOn,
        ends_on: schedule.endsOn,
      };
    }
    return {
      invoice_id: emitted.invoice.id,
      access_key: emitted.invoice.accessKey ?? '',
      status: emitted.invoice.status,
      ...(emitted.warnings?.length && { warnings: emitted.warnings }),
    };
  };
}
