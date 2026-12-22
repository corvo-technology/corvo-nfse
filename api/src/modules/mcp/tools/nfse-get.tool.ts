import { plainToInstance } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { InvoiceService } from '@/modules/invoice/application/invoice.service';
import { toDetailedInvoice } from './public-shapes';
import { TYPE_PROPERTY } from './nfe.tools';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

type Handler = (params: unknown, ctx: AuthContext) => Promise<unknown>;

/** One note that carries an externalId. */
export interface ExternalIdMatch {
  id: string;
  type: string;
  status: string;
  createdAt: Date | string;
}

export const NFSE_GET_TOOL = {
  name: 'nfse_get',
  description:
    'Get one NFS-e by its internal invoice id (the id returned by nfse_issue and nfse_list), including status, amounts, customer and the events timeline (every status change with its reason and time). Use it to explain why a note was rejected or what happened to it. To look a note up by access key use nfse_query. Instead of invoice_id you can pass external_id, your own reference sent when issuing: it searches NFS-e, NF-e and NFC-e (type is not needed) and returns the note; since an external_id is not unique, when more than one note has it you get ambiguous: true with the matches (id, type, status, createdAt) and call again with the invoice_id you want. Fails when the id does not exist in this workspace and environment. With type "nfe" or "nfce" it returns the NF-e or NFC-e and its timeline (states and fiscal events); the NFC-e also has qrCode and urlChave.',
  inputSchema: {
    type: 'object',
    properties: {
      type: TYPE_PROPERTY,
      invoice_id: {
        type: 'string',
        description:
          'Internal invoice id (UUID). Required unless external_id is given.',
      },
      external_id: {
        type: 'string',
        description:
          'Your own reference of the note (the external_id sent when issuing), exact match, any type. Use it instead of invoice_id.',
      },
    },
  },
} as const;

class NfseGetInput {
  @IsUUID() invoice_id!: string;
}

class ExternalIdInput {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(255) external_id?: string;
  @IsOptional() @IsUUID() invoice_id?: string;
}

/**
 * Lets `nfse_get` take `external_id` in place of `invoice_id`: one match goes on to the real handler
 * (with the type of the note); none is an error; several come back as a list to choose from.
 */
export function withExternalId(
  find: (ctx: AuthContext, externalId: string) => Promise<ExternalIdMatch[]>,
  inner: Handler,
): Handler {
  return async (rawParams, ctx) => {
    const raw = (rawParams ?? {}) as Record<string, unknown>;
    if (raw.external_id === undefined) {
      if (raw.invoice_id === undefined)
        throw new McpToolError(
          'Invalid input: invoice_id or external_id is required',
        );
      return inner(rawParams, ctx);
    }
    const params = plainToInstance(ExternalIdInput, raw);
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    if (params.invoice_id !== undefined)
      throw new McpToolError(
        'Invalid input: pass invoice_id or external_id, not both',
      );
    const matches = await find(ctx, params.external_id!);
    if (matches.length === 0)
      throw new McpToolError(
        `INVOICE_NOT_FOUND: no invoice with external_id "${params.external_id}" in this workspace and environment`,
      );
    if (matches.length > 1)
      return {
        ambiguous: true,
        message:
          'More than one invoice has this external_id: call nfse_get again with the invoice_id (and type) of the one you want.',
        matches: matches.map((m) => ({
          invoice_id: m.id,
          type: m.type,
          status: m.status,
          created_at: m.createdAt,
        })),
      };
    return inner({ invoice_id: matches[0].id, type: matches[0].type }, ctx);
  };
}

export function createNfseGetHandler(
  invoiceService: Pick<InvoiceService, 'findById' | 'getEvents'>,
) {
  return async function nfseGetHandler(rawParams: unknown, ctx: AuthContext) {
    const params = plainToInstance(
      NfseGetInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const environment = executionEnvironment(ctx);
    const invoice = await invoiceService.findById(
      params.invoice_id,
      ctx.activeTenantId,
      environment,
    );
    const events = await invoiceService.getEvents(
      params.invoice_id,
      ctx.activeTenantId,
      environment,
    );
    return {
      invoice: toDetailedInvoice(invoice),
      events: events.map((event) => event.toJSON()),
    };
  };
}
