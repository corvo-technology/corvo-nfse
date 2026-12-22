import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { InvoiceBatchService } from '@/modules/invoice/application/invoice-batch.service';
import type { BatchItemError } from '@/modules/invoice/application/invoice-batch-error';
import { NfseIssueBatchInput, NfseIssueInput } from '../dto/tool-input.dto';
import { NFSE_ISSUE_PROPERTIES, toCreateInvoiceDto } from './nfse-issue.tool';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  previewResult,
  type PreviewResult,
} from './confirmation';
import { describeValidationErrors, invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export const NFSE_ISSUE_BATCH_TOOL = {
  name: 'nfse_issue_batch',
  description:
    'Emit up to 50 NFS-e in one call, for one company or several. Use it for spreadsheets or any list of invoices instead of calling nfse_issue repeatedly; split longer lists into batches of 50. ' +
    'Each item takes the same fields as nfse_issue (company_tax_id or company_id, plus amount or services; customer, competence_date, service_code etc. are optional). ' +
    'ALWAYS send a stable idempotency_key per item (for example "<file>-row-<n>"): if a call times out, repeat it as it was, and even after a new preview and confirmation nothing is issued twice. ' +
    'Items are checked one by one: invalid items come back rejected with an error and are not saved, the valid ones are saved together. ' +
    'Read results by index (the item position, starting at 0), report the rejected rows with their error.message so the user can fix them, and resend only those. Accepted items are already saved: never resend them as new invoices. ' +
    'Items with replayed true were already saved by an earlier call with the same idempotency_key. Issuance is asynchronous: follow each invoice with nfse_query.' +
    CONFIRM_NOTE +
    ' The preview shows the number of invoices, the total amount, the companies and how many e-mails go out; items that would be rejected are listed with their error.',
  inputSchema: {
    type: 'object',
    properties: {
      invoices: {
        type: 'array',
        minItems: 1,
        maxItems: 50,
        description:
          'Invoices to issue (1 to 50). Each item has the same fields as nfse_issue; items may belong to different companies.',
        items: {
          type: 'object',
          properties: NFSE_ISSUE_PROPERTIES,
        },
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['invoices'],
  },
} as const;

type BatchToolResult = {
  index: number;
  status: 'accepted' | 'rejected';
  replayed?: true;
  invoice_id?: string;
  access_key?: string;
  invoice_status?: string;
  error?: BatchItemError;
};

export function createNfseIssueBatchHandler(batchService: InvoiceBatchService) {
  return async function nfseIssueBatchHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<
    | PreviewResult<object>
    | {
        total: number;
        accepted: number;
        rejected: number;
        results: BatchToolResult[];
      }
  > {
    const input = plainToInstance(
      NfseIssueBatchInput,
      rawParams as Record<string, unknown>,
    );
    const inputErrors = await validate(input);
    if (inputErrors.length > 0) throw invalidInput(inputErrors);

    const results = new Array<BatchToolResult>(input.invoices.length);
    const toSend: unknown[] = [];
    const sentIndexes: number[] = [];
    for (const [index, raw] of input.invoices.entries()) {
      const mapped = await mapItem(raw);
      if ('error' in mapped) {
        results[index] = { index, status: 'rejected', error: mapped.error };
        continue;
      }
      toSend.push(mapped.dto);
      sentIndexes.push(index);
    }

    if (input.confirm !== true) return batchPreview(toSend, results);

    if (toSend.length > 0) {
      const outcome = await batchService.emitBatch(toSend, ctx.tenantId, ctx);
      for (const item of outcome.results) {
        const index = sentIndexes[item.index];
        results[index] =
          item.status === 'accepted'
            ? {
                index,
                status: 'accepted',
                ...(item.replayed ? { replayed: true as const } : {}),
                invoice_id: item.invoice.id,
                access_key: item.invoice.accessKey ?? '',
                invoice_status: item.invoice.status,
              }
            : { index, status: 'rejected', error: item.error };
      }
    }

    const accepted = results.filter((r) => r.status === 'accepted').length;
    return {
      total: results.length,
      accepted,
      rejected: results.length - accepted,
      results,
    };
  };
}

type PreviewDto = {
  companyId?: string;
  companyTaxId?: string;
  amount?: number;
  options?: { email?: boolean };
};

/** What the batch would do, from the items alone: nothing is saved or sent. */
function batchPreview(valid: unknown[], results: BatchToolResult[]) {
  const companies = new Map<string, number>();
  let total = 0;
  let emails = 0;
  for (const dto of valid as PreviewDto[]) {
    const company = dto.companyId ?? dto.companyTaxId ?? 'unknown';
    companies.set(company, (companies.get(company) ?? 0) + 1);
    total += Number(dto.amount ?? 0);
    if (dto.options?.email) emails += 1;
  }
  return previewResult({
    action: 'issue_batch',
    invoices_to_issue: valid.length,
    total_amount: Math.round(total * 100) / 100,
    currency: 'BRL',
    companies: [...companies].map(([company, count]) => ({ company, count })),
    emails_to_send: emails,
    would_be_rejected: results.filter((r) => r),
  });
}

async function mapItem(
  raw: unknown,
): Promise<{ dto: unknown } | { error: BatchItemError }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return {
      error: {
        code: 'ERROR_VALIDATION',
        message: 'Each item must be an object',
      },
    };
  const params = plainToInstance(
    NfseIssueInput,
    raw as Record<string, unknown>,
  );
  const errors = await validate(params);
  if (errors.length > 0)
    return {
      error: {
        code: 'ERROR_VALIDATION',
        message: describeValidationErrors(errors).join('; '),
      },
    };
  try {
    return {
      dto: {
        ...toCreateInvoiceDto(params),
        idempotencyKey: params.idempotency_key,
      },
    };
  } catch (error) {
    if (!(error instanceof McpToolError)) throw error;
    return {
      error: {
        code: 'ERROR_VALIDATION',
        message: error.message.replace(/^Invalid input: /, ''),
      },
    };
  }
}
