import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsUUID,
  MaxLength,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { InvoiceService } from '@/modules/invoice/application/invoice.service';
import {
  CONFIRMATION_PROPERTIES,
  previewResult,
  type PreviewResult,
} from './confirmation';
import { compact } from './emission-preview';
import { TYPE_PROPERTY } from './nfe.tools';
import { toPublicInvoice } from './public-shapes';
import { invalidInput } from './tool-input-errors';

export class NfseEmailResendInput {
  @IsUUID() invoice_id!: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}

export const NFSE_EMAIL_RESEND_TOOL = {
  name: 'nfse_email_resend',
  description:
    'Resend an authorized NFS-e, NF-e or NFC-e (PDF and XML) by email. By default it goes to the customer email on the invoice; pass email to send to another address. Fails when the invoice is not authorized yet, is cancelled, or has no customer email and none is given. Confirm the destination with the user before calling. In a live (production) connection, sending to an address other than the one on the note needs a confirmation: nothing is sent on the first call, which returns a preview and a confirmation_token to show to the user; after they agree call again with the same arguments plus confirm: true and that token. The address of the note, and any call of a test connection, go directly.',
  inputSchema: {
    type: 'object',
    properties: {
      type: TYPE_PROPERTY,
      invoice_id: {
        type: 'string',
        description: 'UUID of the authorized invoice',
      },
      email: {
        type: 'string',
        maxLength: 254,
        description:
          'Optional destination address, instead of the customer email on the invoice',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['invoice_id'],
  },
} as const;

async function parse(rawParams: unknown): Promise<NfseEmailResendInput> {
  const params = plainToInstance(
    NfseEmailResendInput,
    rawParams as Record<string, unknown>,
  );
  if (typeof params.email === 'string') params.email = params.email.trim();
  const errors = await validate(params);
  if (errors.length > 0) throw invalidInput(errors);
  return params;
}

/** Whether `email` is an address other than the one the note would go to on its own. */
export const isOtherAddress = (
  email: string,
  onNote: string | null | undefined,
): boolean => email.toLowerCase() !== (onNote ?? '').trim().toLowerCase();

/** A live resend needs a confirmation only when it goes somewhere new. */
export function nfseEmailResendNeedsConfirmation(
  invoiceService: Pick<InvoiceService, 'findById'>,
) {
  return async (rawParams: unknown, ctx: AuthContext): Promise<boolean> => {
    const { invoice_id, email } = await parse(rawParams);
    if (!email) return false;
    const note = await invoiceService.findById(
      invoice_id,
      ctx.activeTenantId,
      executionEnvironment(ctx),
    );
    return isOtherAddress(email, note.customerSnapshot?.email);
  };
}

export function createNfseEmailResendHandler(
  invoiceService: Pick<InvoiceService, 'requestEmail' | 'findById'>,
) {
  return async function nfseEmailResendHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<
    | PreviewResult<object>
    | { invoice_id: string; email_id: string; status: string }
  > {
    const params = await parse(rawParams);
    // Only reached without confirm in live when the address is a new one.
    if (
      executionEnvironment(ctx) === 'live' &&
      (rawParams as { confirm?: unknown }).confirm !== true &&
      params.email
    ) {
      const note = await invoiceService.findById(
        params.invoice_id,
        ctx.activeTenantId,
        'live',
      );
      if (isOtherAddress(params.email, note.customerSnapshot?.email)) {
        const view = toPublicInvoice(note);
        return previewResult(
          compact({
            action: 'email_resend',
            type: 'nfse',
            invoice_id: view.id,
            status: view.status,
            number: view.number,
            customer_name: view.customer_name,
            amount: view.amount,
            email_on_note: note.customerSnapshot?.email,
            send_to: params.email,
          }),
        );
      }
    }
    const result = await invoiceService.requestEmail(
      params.invoice_id,
      ctx.activeTenantId,
      undefined,
      executionEnvironment(ctx),
      params.email,
    );
    return {
      invoice_id: params.invoice_id,
      email_id: result.emailId,
      status: result.status,
    };
  };
}
