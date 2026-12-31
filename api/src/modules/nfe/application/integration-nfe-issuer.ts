import { HttpException, Inject, Injectable } from '@nestjs/common';
import { BillingRuleError } from '@/modules/billing/domain/billing-period';
import type { IntegrationEnvironment } from '@/modules/integrations/domain/connector';
import type {
  CancelInvoiceCommand,
  CancelInvoiceResult,
} from '@/modules/integrations/domain/invoice-cancellation.port';
import {
  ProductInvoicePort,
  ProductInvoiceRefused,
  type IssueProductInvoiceCommand,
} from '@/modules/integrations/domain/product-invoice.port';
import { QuotaExceededError } from '@/modules/plans/application/quota.service';
import { validateDto } from '@/shared/http/validate-dto';
import { INfeDocumentRepository } from '../domain/nfe-document.repository';
import { NfeRequestDto } from '../http/nfe.dto';
import { NfeCancelService } from './nfe-cancel.service';
import { NfeIntakeService } from './nfe-intake.service';
import { NfeResubmitService } from './nfe-resubmit.service';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The `details` of a validation answer as `field: message`; the messages never quote the value. */
function detailsOf(body: Record<string, unknown>): string {
  const details = Array.isArray(body.details) ? body.details : [];
  const lines = details
    .filter(isObject)
    .map((detail) => `${String(detail.field)}: ${String(detail.message)}`);
  return (lines.join('; ') || String(body.message ?? body.code)).slice(0, 400);
}

function refusalOf(error: unknown): ProductInvoiceRefused | null {
  if (error instanceof QuotaExceededError || error instanceof BillingRuleError)
    return new ProductInvoiceRefused('quota', error.message);
  if (!(error instanceof HttpException)) return null;
  const response = error.getResponse();
  const body = isObject(response) ? response : {};
  if (body.code === 'IDEMPOTENCY_KEY_REUSED')
    return new ProductInvoiceRefused('key_reused', detailsOf(body));
  // What is wrong with the company, its certificate or its NF-e settings, not with the sale.
  if (body.type === 'configuration' || error.getStatus() === 404)
    return new ProductInvoiceRefused('company', detailsOf(body));
  if (error.getStatus() === 400 || error.getStatus() === 422)
    return new ProductInvoiceRefused('invalid', detailsOf(body));
  return null;
}

/** The NF-e of a sales platform goes in through the same checks and intake as `POST /v1/invoices`. */
@Injectable()
export class IntegrationNfeIssuer extends ProductInvoicePort {
  constructor(
    private readonly intake: NfeIntakeService,
    private readonly cancellation: NfeCancelService,
    private readonly resubmission: NfeResubmitService,
    @Inject(INfeDocumentRepository)
    private readonly documents: INfeDocumentRepository,
  ) {
    super();
  }

  async issue(
    command: IssueProductInvoiceCommand,
  ): Promise<{ invoiceId: string }> {
    try {
      const dto = await validateDto(NfeRequestDto, command.request);
      const { id } = await this.intake.submit(
        command.tenantId,
        command.environment,
        dto,
        command.idempotencyKey,
      );
      return { invoiceId: id };
    } catch (error) {
      throw refusalOf(error) ?? error;
    }
  }

  async findByIdempotencyKey(
    tenantId: string,
    environment: IntegrationEnvironment,
    idempotencyKey: string,
  ): Promise<string | null> {
    const found = await this.documents.findByIdempotencyKey(
      idempotencyKey,
      tenantId,
      environment,
    );
    return found?.id ?? null;
  }

  async cancel(command: CancelInvoiceCommand): Promise<CancelInvoiceResult> {
    const { invoiceId, tenantId, environment } = command;
    const document = await this.documents.findById(
      invoiceId,
      tenantId,
      environment,
      { model: 55 },
    );
    if (!document) return { ok: false, message: 'NF-e not found' };
    switch (document.status) {
      // Nothing authorized, or the cancellation is already on its way.
      case 'cancelling':
      case 'cancelled':
      case 'denied':
      case 'discarded':
        return { ok: true };
      // A rejected NF-e could still be corrected and sent: discarding it closes that door.
      case 'rejected':
        await this.resubmission.discard(invoiceId, tenantId, environment, 55);
        return { ok: true };
      case 'authorized':
        break;
      default:
        return {
          ok: false,
          message: `The NF-e is still being authorized (${document.status}); try again once it ends`,
        };
    }
    try {
      await this.cancellation.cancel(
        invoiceId,
        tenantId,
        environment,
        command.description,
      );
      return { ok: true };
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500)
        return { ok: false, message: error.message };
      throw error;
    }
  }
}
