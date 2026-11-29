import type { IInvoiceRepository } from '@/modules/invoice/domain/invoice.repository';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { InvoiceService } from '@/modules/invoice/application/invoice.service';
import { NfseDownloadPdfInput } from '../dto/tool-input.dto';
import { resolveNfseInvoice } from './nfse-query.tool';
import { TYPE_PROPERTY } from './nfe.tools';
import { invalidInput } from './tool-input-errors';

export const NFSE_DOWNLOAD_PDF_TOOL = {
  name: 'nfse_download_pdf',
  description:
    'Get the PDF of an authorized NFS-e invoice, by invoice_id or by access_key. By default it returns a temporary signed download link (valid for one hour), the same as nfse_get_download_url: the link is preferred, because the PDF itself is large for an agent to carry. Pass inline: true only when you really need the file content as a base64-encoded string. With type "nfe" or "nfce" send invoice_id (the DANFE or DANFCE comes only as a link).',
  inputSchema: {
    type: 'object',
    properties: {
      type: TYPE_PROPERTY,
      invoice_id: {
        type: 'string',
        description:
          'UUID of the invoice (NFS-e, NF-e or NFC-e). Use it or access_key.',
      },
      access_key: {
        type: 'string',
        description:
          'The NFS-e access key. Use it or invoice_id (required for NFS-e when there is no invoice_id).',
      },
      inline: {
        type: 'boolean',
        description:
          'true returns pdf_base64 instead of a link. Default false (link).',
      },
    },
    required: [],
  },
} as const;

export type NfseDownloadPdfResult =
  | {
      invoice_id: string;
      access_key: string | null;
      download_url: string;
      expires_at: string;
      file_name: string;
      mime_type: string;
    }
  | { invoice_id: string; access_key: string | null; pdf_base64: string };

export function createNfseDownloadPdfHandler(
  invoiceService: InvoiceService,
  invoiceRepo: Pick<
    IInvoiceRepository,
    'findByAccessKeyAndTenantId' | 'findByIdAndTenantId'
  >,
) {
  return async function nfseDownloadPdfHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<NfseDownloadPdfResult> {
    const params = plainToInstance(
      NfseDownloadPdfInput,
      rawParams as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) {
      throw invalidInput(errors);
    }

    const invoice = await resolveNfseInvoice(invoiceRepo, params, ctx);

    if (params.inline === true) {
      // Real getPdf(): throws NotFoundException unless the invoice is authorized.
      const pdf = await invoiceService.getPdf(
        invoice.id,
        ctx.activeTenantId,
        executionEnvironment(ctx),
      );
      return {
        invoice_id: invoice.id,
        access_key: invoice.accessKey ?? params.access_key ?? null,
        pdf_base64: pdf.toString('base64'),
      };
    }

    const document = await invoiceService.getDownloadUrl(
      invoice.id,
      ctx.activeTenantId,
      'pdf',
      executionEnvironment(ctx),
    );
    return {
      invoice_id: invoice.id,
      access_key: invoice.accessKey ?? params.access_key ?? null,
      download_url: document.url,
      expires_at: document.expiresAt.toISOString(),
      file_name: document.fileName,
      mime_type: document.mimeType,
    };
  };
}
