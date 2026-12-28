import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  validate,
} from 'class-validator';
import QRCode from 'qrcode';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { BillingUsageService } from '@/modules/billing/application/billing-usage.service';
import { sharedPlanRefusal } from '@/modules/billing/domain/shared-plan-refusal';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { CheckoutRouterService } from '@/modules/billing/application/checkout-router.service';
import {
  AVULSO_MIN_UNITS,
  AVULSO_UNIT_CENTS,
} from '@/modules/credits/domain/avulso';
import { McpToolResult, type McpContent } from '../mcp.server';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  previewResult,
  type PreviewResult,
} from './confirmation';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export const CREDITS_PURCHASE_TOOL = {
  name: 'credits_purchase',
  description:
    `Create a charge to buy avulso invoice credits (R$ ${(AVULSO_UNIT_CENTS / 100).toFixed(2)} per note, minimum ${AVULSO_MIN_UNITS} notes, they never expire). ` +
    `Unit price is ${AVULSO_UNIT_CENTS / 100} BRL: before calling, confirm the quantity and the total amount with the person. ` +
    'One avulso pays 1 NFS-e or 10 NF-e/NFC-e. method "pix" returns a QR Code image, the copy-and-paste code and a payment link; method "card" returns a Stripe checkout link. ' +
    'The person always completes the payment: show the QR Code or the link, then follow it with payment_status. This tool only creates the charge.' +
    CONFIRM_NOTE +
    ' The preview shows the quantity, the total in BRL and the method.',
  inputSchema: {
    type: 'object',
    properties: {
      units: {
        type: 'integer',
        minimum: AVULSO_MIN_UNITS,
        description: `Number of invoices to buy (at least ${AVULSO_MIN_UNITS}).`,
      },
      method: {
        type: 'string',
        enum: ['pix', 'card'],
        description: 'How the person will pay.',
      },
      tax_id: {
        type: 'string',
        description:
          'Pix only: CPF or CNPJ of the buyer, who receives the invoice for these credits. Omit to use the first company of the workspace.',
      },
      name: {
        type: 'string',
        description:
          'Pix only: name of the buyer. Omit to use the company name.',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['units', 'method'],
  },
} as const;

class CreditsPurchaseInput {
  @IsInt() @Min(AVULSO_MIN_UNITS) units!: number;
  @IsIn(['pix', 'card']) method!: 'pix' | 'card';
  @IsOptional() @IsString() @MaxLength(20) tax_id?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

const BRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

function errorCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' && body !== null
    ? (body as { code?: string }).code
    : undefined;
}

export function createCreditsPurchaseHandler(
  checkout: Pick<CheckoutRouterService, 'start'>,
  companies?: Pick<CompanyService, 'listPage'>,
  usage?: Pick<BillingUsageService, 'status'>,
) {
  /** The buyer who receives the invoice: what was passed, else the workspace's first company. */
  async function buyer(
    params: CreditsPurchaseInput,
    ctx: AuthContext,
  ): Promise<{ name?: string; taxID?: string }> {
    if (params.tax_id?.trim())
      return { name: params.name?.trim(), taxID: params.tax_id };
    const page = await companies?.listPage(
      ctx.tenantId,
      { limit: 1 },
      executionEnvironment(ctx),
    );
    const company = page?.data[0]?.toSnapshot();
    if (!company)
      throw new McpToolError(
        'Informe tax_id (CPF ou CNPJ de quem recebe a nota) para pagar com Pix, ou cadastre uma empresa antes.',
      );
    return {
      name: params.name?.trim() || company.legalName,
      taxID: company.taxId,
    };
  }

  return async function creditsPurchaseHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ): Promise<McpToolResult | PreviewResult<object>> {
    const params = plainToInstance(
      CreditsPurchaseInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);

    // Refused before the preview: a shared workspace buys nothing.
    if ((await usage?.status(ctx.activeTenantId))?.shared)
      throw sharedPlanRefusal();

    const amountCents = params.units * AVULSO_UNIT_CENTS;
    const amount = BRL.format(amountCents / 100).replaceAll(
      String.fromCharCode(160),
      ' ',
    );
    if (params.confirm !== true)
      return previewResult({
        action: 'credits_purchase',
        units: params.units,
        unit_price_cents: AVULSO_UNIT_CENTS,
        amount_cents: amountCents,
        amount,
        method: params.method,
      });
    let result: Awaited<ReturnType<typeof checkout.start>>;
    try {
      result = await checkout.start(
        ctx.activeTenantId,
        {
          kind: 'avulso',
          units: params.units,
          method: params.method,
          ...(params.method === 'pix'
            ? { customer: await buyer(params, ctx) }
            : {}),
        },
        `mcp-${randomUUID()}`,
      );
    } catch (error) {
      if (errorCode(error) === 'PIX_UNAVAILABLE')
        throw new McpToolError(
          'Pix indisponível agora. Tente com cartão (method: card).',
        );
      throw error;
    }

    if (params.method === 'card') {
      const card = result as {
        url: string;
        paymentId?: string;
        sessionId?: string;
      };
      return new McpToolResult([
        {
          type: 'text',
          text: JSON.stringify({
            payment_id: card.paymentId ?? null,
            session_id: card.sessionId ?? null,
            method: 'card',
            units: params.units,
            amount_cents: amountCents,
            amount,
            checkout_url: card.url,
            next_step:
              'Mostre o link para a pessoa pagar com cartão. Depois consulte com payment_status.',
          }),
        },
      ]);
    }

    const pix = result as {
      brCode: string | null;
      paymentLinkUrl: string;
      expiresAt: string | null;
      paymentId?: string;
    };
    const content: McpContent[] = [
      {
        type: 'text',
        text: JSON.stringify({
          payment_id: pix.paymentId ?? null,
          method: 'pix',
          units: params.units,
          amount_cents: amountCents,
          amount,
          expires_at: pix.expiresAt,
          pix_copy_paste: pix.brCode,
          payment_link_url: pix.paymentLinkUrl,
          next_step:
            'Mostre o QR Code ou o código copia-e-cola para a pessoa pagar. Depois consulte com payment_status.',
        }),
      },
    ];
    if (pix.brCode) {
      const png = await QRCode.toBuffer(pix.brCode, {
        type: 'png',
        width: 320,
      });
      content.push({
        type: 'image',
        mimeType: 'image/png',
        data: png.toString('base64'),
      });
    }
    return new McpToolResult(content);
  };
}
