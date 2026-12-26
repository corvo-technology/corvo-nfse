import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { InvoiceService } from '@/modules/invoice/application/invoice.service';
import type { IInvoiceRepository } from '@/modules/invoice/domain/invoice.repository';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NfseGetDownloadUrlInput } from '../dto/tool-input.dto';
import { resolveNfseInvoice } from './nfse-query.tool';
import { TYPE_PROPERTY } from './nfe.tools';
import { invalidInput } from './tool-input-errors';

export const NFSE_GET_DOWNLOAD_URL_TOOL = {
  name: 'nfse_get_download_url',
  description:
    'Generate a temporary signed download URL for the PDF or XML of an authorized NFS-e invoice, by invoice_id or by access_key. The URL expires in one hour. With type "nfe" or "nfce" send invoice_id (the XML is the authorized nfeProc; the PDF is the DANFE, or the DANFCE of 80 mm for a NFC-e).',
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
      format: {
        type: 'string',
        enum: ['pdf', 'xml'],
        description: 'Document format to download',
      },
    },
    required: ['format'],
  },
} as const;

export function createNfseGetDownloadUrlHandler(
  invoiceService: InvoiceService,
  invoiceRepo: Pick<
    IInvoiceRepository,
    'findByAccessKeyAndTenantId' | 'findByIdAndTenantId'
  >,
) {
  return async function nfseGetDownloadUrlHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<{
    invoice_id: string;
    access_key: string | null;
    format: 'pdf' | 'xml';
    download_url: string;
    expires_at: string;
    file_name: string;
    mime_type: string;
  }> {
    const params = plainToInstance(
      NfseGetDownloadUrlInput,
      rawParams as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) {
      throw invalidInput(errors);
    }

    const invoice = await resolveNfseInvoice(invoiceRepo, params, ctx);

    const document = await invoiceService.getDownloadUrl(
      invoice.id,
      ctx.activeTenantId,
      params.format,
      executionEnvironment(ctx),
    );

    return {
      invoice_id: invoice.id,
      access_key: invoice.accessKey ?? params.access_key ?? null,
      format: params.format,
      download_url: document.url,
      expires_at: document.expiresAt.toISOString(),
      file_name: document.fileName,
      mime_type: document.mimeType,
    };
  };
}
