import type { IInvoiceRepository } from '@/modules/invoice/domain/invoice.repository';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { Invoice } from '@/modules/invoice/domain/invoice';
import { NfseQueryInput } from '../dto/tool-input.dto';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export const NFSE_QUERY_TOOL = {
  name: 'nfse_query',
  description:
    'Query the status of an NFS-e invoice by its access key. Only for NFS-e (50-digit key): for an NF-e or NFC-e (44-digit key) use nfse_get with type "nfe" or "nfce" and the invoice_id (find it with nfse_list).',
  inputSchema: {
    type: 'object',
    properties: {
      access_key: {
        type: 'string',
        description: 'The NFS-e access key (chave de acesso)',
      },
    },
    required: ['access_key'],
  },
} as const;

/** Lookup always uses the repository's tenant and environment contract. */
export async function findInvoiceByAccessKey(
  invoiceRepo: Pick<IInvoiceRepository, 'findByAccessKeyAndTenantId'>,
  accessKey: string,
  ctx: AuthContext,
): Promise<Invoice | null> {
  return invoiceRepo.findByAccessKeyAndTenantId(
    accessKey,
    ctx.activeTenantId,
    executionEnvironment(ctx),
  );
}

/** An NF-e or NFC-e key has 44 digits; an NFS-e key is longer, so it can never be one of them. */
const GOODS_ACCESS_KEY = /^\d{44}$/;

export function rejectGoodsAccessKey(accessKey: string): void {
  if (GOODS_ACCESS_KEY.test(accessKey.trim()))
    throw new McpToolError(
      'This is the access key of an NF-e or NFC-e (44 digits). This tool is for NFS-e: use nfse_get with type "nfe" or "nfce" and the invoice_id (nfse_list with the same type finds it).',
    );
}

/**
 * The NFS-e of a tool call that takes `invoice_id` or `access_key`, always inside the tenant and
 * the environment of the caller. Throws a message the agent can act on when neither (or a note
 * that is not there) is sent.
 */
export async function resolveNfseInvoice(
  invoiceRepo: Pick<
    IInvoiceRepository,
    'findByAccessKeyAndTenantId' | 'findByIdAndTenantId'
  >,
  input: { invoice_id?: string; access_key?: string },
  ctx: AuthContext,
): Promise<Invoice> {
  if (input.invoice_id) {
    const invoice = await invoiceRepo.findByIdAndTenantId(
      input.invoice_id,
      ctx.activeTenantId,
      executionEnvironment(ctx),
    );
    if (!invoice)
      throw new McpToolError(`Invoice not found: ${input.invoice_id}`);
    return invoice;
  }
  if (!input.access_key)
    throw new McpToolError('Invalid input: send invoice_id or access_key');
  rejectGoodsAccessKey(input.access_key);
  const invoice = await findInvoiceByAccessKey(
    invoiceRepo,
    input.access_key,
    ctx,
  );
  if (!invoice)
    throw new McpToolError(
      `Invoice not found for access key: ${input.access_key}`,
    );
  return invoice;
}

export function createNfseQueryHandler(
  invoiceRepo: Pick<IInvoiceRepository, 'findByAccessKeyAndTenantId'>,
) {
  return async function nfseQueryHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<{
    access_key: string;
    status: string;
    nfse_number: string | null;
    authorized_at: string | null;
    last_error: string | null;
  }> {
    const params = plainToInstance(
      NfseQueryInput,
      rawParams as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) {
      throw invalidInput(errors);
    }

    rejectGoodsAccessKey(params.access_key);
    const invoice = await findInvoiceByAccessKey(
      invoiceRepo,
      params.access_key,
      ctx,
    );
    if (!invoice) {
      throw new McpToolError(
        `Invoice not found for access key: ${params.access_key}`,
      );
    }

    // Invoice exposes getters for status/nfseNumber but not for
    // authorizedAt/lastErrorMessage — read those from the snapshot.
    const snapshot = invoice.toSnapshot();
    return {
      access_key: params.access_key,
      status: invoice.status,
      nfse_number: invoice.nfseNumber?.toString() ?? null,
      authorized_at: snapshot.authorizedAt?.toISOString() ?? null,
      last_error: invoice.toJSON().lastErrorMessage ?? null,
    };
  };
}
