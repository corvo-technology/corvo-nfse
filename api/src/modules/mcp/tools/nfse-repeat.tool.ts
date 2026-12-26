import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { EmissionRouterService } from '@/modules/invoice-schedule/application/emission-router.service';
import type { Invoice } from '@/modules/invoice/domain/invoice';
import type { IInvoiceRepository } from '@/modules/invoice/domain/invoice.repository';
import type { CreateInvoiceDto } from '@/modules/invoice/http/invoice.dto';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';
import {
  CONFIRMATION_PROPERTIES,
  LIVE_CONFIRM_NOTE,
  type PreviewResult,
} from './confirmation';
import { previewNfse, type PreviewCompanies } from './emission-preview';

export class NfseRepeatInput {
  /** The note to copy: its id or its access key. */
  @ValidateIf((o: NfseRepeatInput) => !o.access_key)
  @IsUUID()
  invoice_id?: string;

  @ValidateIf((o: NfseRepeatInput) => !o.invoice_id)
  @IsString()
  access_key?: string;

  @IsOptional() @IsNumber() @IsPositive() amount?: number;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsDateString() competence_date?: string;
  @IsOptional() @IsString() @MaxLength(255) idempotency_key?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

export const NFSE_REPEAT_TOOL = {
  name: 'nfse_repeat',
  description:
    'Issue a new NFS-e copying a previous one: same company, customer, service description, service code, municipality, amount, discount, deduction, purchase order and notes. ' +
    'Use it for "emit the same invoice as last month for customer X": find the previous note with nfse_list or nfse_query, then pass its invoice_id or access_key. ' +
    'Optional amount, description and competence_date replace the copied values (a new amount drops the copied discount and deduction); competence_date defaults to today (America/Sao_Paulo). ' +
    'It uses a credit like nfse_issue and returns immediately with the queued status; use nfse_query to follow it. Confirm amount and customer with the user before calling.' +
    LIVE_CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'UUID of the note to copy. Use this or access_key.',
      },
      access_key: {
        type: 'string',
        description: 'Access key of the note to copy. Use this or invoice_id.',
      },
      amount: {
        type: 'number',
        description: 'New total in BRL. Defaults to the copied amount.',
      },
      description: {
        type: 'string',
        description: 'New service description. Defaults to the copied one.',
      },
      competence_date: {
        type: 'string',
        description: 'YYYY-MM-DD. Defaults to today (America/Sao_Paulo).',
      },
      idempotency_key: {
        type: 'string',
        description:
          'Repeat the same key to avoid issuing twice. In a live connection, when left out, one is derived from the confirmation_token.',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: [],
  },
} as const;

const SAO_PAULO_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo',
});

type SavedCustomer = ReturnType<Invoice['toSnapshot']>['customerSnapshot'];

/** The customer of the new request, rebuilt from the saved one. */
function repeatedCustomer(customer: SavedCustomer) {
  if (!customer) return undefined;
  // A customer abroad: only its foreign address goes along. The saved Brazilian-looking
  // address (city, state "EX") is derived, and the intake rejects it next to customer.foreign.
  if (customer.foreign)
    return {
      name: customer.name,
      email: customer.email,
      foreign: customer.foreign,
    };
  return {
    taxId: customer.taxId,
    name: customer.name,
    email: customer.email,
    // The whole saved address goes along (CEP, street, number, district, cityCode...),
    // not just city and state: the Sefin needs it when the ISS is withheld.
    address: customer.address ? { ...customer.address } : undefined,
  };
}

export function createNfseRepeatHandler(
  emitter: Pick<EmissionRouterService, 'emit' | 'preview'>,
  invoiceRepo: Pick<
    IInvoiceRepository,
    'findByIdAndTenantId' | 'findByAccessKeyAndTenantId'
  >,
  companies: PreviewCompanies,
) {
  return async function nfseRepeatHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<
    | PreviewResult<object>
    | {
        invoice_id: string;
        access_key: string;
        status: string;
        copied_from_invoice_id: string;
      }
  > {
    const params = plainToInstance(
      NfseRepeatInput,
      rawParams as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);

    const environment = executionEnvironment(ctx);
    const source = params.invoice_id
      ? await invoiceRepo.findByIdAndTenantId(
          params.invoice_id,
          ctx.activeTenantId,
          environment,
        )
      : await invoiceRepo.findByAccessKeyAndTenantId(
          params.access_key as string,
          ctx.activeTenantId,
          environment,
        );
    if (!source) {
      throw new McpToolError(
        `Invoice not found: ${params.invoice_id ?? params.access_key}`,
      );
    }

    const snapshot = source.toSnapshot();
    const customer = snapshot.customerSnapshot;
    const service = snapshot.serviceSnapshot;
    const keepsAmount = params.amount === undefined;
    const dto = {
      companyId: snapshot.companyId,
      customer: repeatedCustomer(customer),
      service: {
        code: service.code,
        municipalityCode: service.municipalityCode,
        description: params.description ?? service.description,
        serviceProfileId: service.serviceProfileId,
        fiscal: service.fiscal,
        foreignTrade: service.foreignTrade,
      },
      amount: params.amount ?? snapshot.amount,
      discount: keepsAmount ? snapshot.discount : undefined,
      deduction: keepsAmount ? snapshot.deduction : undefined,
      purchaseOrder: service.purchaseOrder,
      notes: service.notes,
      competenceDate:
        params.competence_date ?? SAO_PAULO_DATE.format(new Date()),
    } as unknown as CreateInvoiceDto;

    if (environment === 'live' && params.confirm !== true)
      return previewNfse(emitter, companies, dto, ctx, params.idempotency_key, {
        copied_from_invoice_id: source.id,
      });

    const emitted = await emitter.emit(
      dto,
      ctx.tenantId,
      ctx,
      params.idempotency_key,
    );
    if (emitted.kind !== 'invoice')
      throw new Error('Unexpected schedule result while repeating an invoice');
    return {
      invoice_id: emitted.invoice.id,
      access_key: emitted.invoice.accessKey ?? '',
      status: emitted.invoice.status,
      copied_from_invoice_id: source.id,
    };
  };
}
