import { DownloadLinkService } from '@/modules/download-links/download-link.service';
import { QUEUE_RETENTION } from '@/infra/redis/queue-retention';
import { queueFor, queuesHolding } from '@/infra/redis/queue-routing';
import { NfseProviderFactory } from '@/infra/external/nfse/nfse-provider.factory';
import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import { InvoiceLifecycleService } from './invoice-lifecycle.service';
import {
  QuotaService,
  QuotaExceededError,
  QuotaExceededReason,
} from '@/modules/plans/application/quota.service';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Inject,
  ServiceUnavailableException,
  ConflictException,
  UnprocessableEntityException,
  Optional,
} from '@nestjs/common';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import { createHash } from 'crypto';
import { randomUUID } from 'crypto';
import {
  Invoice,
  type InvoiceRequester,
  neverWentOut,
} from '../domain/invoice';
import { currentAuditActor } from '@/modules/account-audit/application/audit-actor.context';
import { InvoiceEvent } from '../domain/invoice-event';
import type { InvoiceStatus } from '../domain/invoice-status';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  INVOICE_REPOSITORY,
  INVOICE_EVENT_REPOSITORY,
  ListInvoicesFilters,
} from '../domain/invoice.repository';
import type {
  IInvoiceRepository,
  IInvoiceEventRepository,
} from '../domain/invoice.repository';
import {
  ConcurrentInvoiceTransitionError,
  InvoiceNotCancellableError,
  InvoiceNotFoundError,
  IdempotencyConflictError,
} from '../domain/errors';
import { CompanyService } from '@/modules/company/application/company.service';
import { CertificateService } from '@/modules/certificate/application/certificate.service';
import { BullmqQueueService } from '@/infra/redis/bullmq-queue.service';
import {
  CancelInvoiceDto,
  CreateInvoiceDto,
  ListInvoicesQuery,
} from '../http/invoice.dto';
import {
  cancellationReason,
  DEFAULT_CANCELLATION_DESCRIPTION,
  type CancellationReason,
} from '../domain/cancellation-reason';
import { cancellationMessage } from './invoice-cancel.handler';
import { InvoiceWebhookPublisher } from './invoice-webhook.publisher';
import type { DocumentFormat } from '@/infra/storage/domain/document-storage';
import {
  DOCUMENT_STORAGE,
  type IDocumentStorage,
} from '@/infra/storage/domain/document-storage';
import { noteTpAmb, tpAmbOf } from '../domain/fiscal/portal-nfse-match';
import { InvoiceIntakeService } from './invoice-intake.service';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { recordSafely } from '@/shared/audit/record-safely';

/** The person or key behind the current request (the audit actor), or the system when nobody is. */
function requesterOfCurrentRequest(): InvoiceRequester {
  const actor = currentAuditActor();
  return actor
    ? { type: actor.type, id: actor.id }
    : { type: 'system', id: null };
}

const EMAIL_LIMIT_PER_MINUTE = 10;

export type PreparedEmission =
  | { kind: 'replay'; invoice: Invoice }
  | {
      kind: 'ready';
      invoice: Invoice;
      event: InvoiceEvent;
      requestHash: string;
    };

/** The address kept on the invoice: only what was informed, or nothing. */
function customerAddressSnapshot(address: {
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  zip?: string;
  cityCode?: string;
  city?: string;
  state?: string;
  municipalityCode?: string;
}) {
  const detail = {
    street: address.street,
    number: address.number,
    complement: address.complement,
    district: address.district,
    zip: address.zip,
    cityCode: address.cityCode,
  };
  const { city, state, municipalityCode } = address;
  const hasDetail = Object.values(detail).some(Boolean);
  if (!city && !state && !municipalityCode && !hasDetail) return undefined;
  // Detail keys only appear when informed, so older snapshots keep their shape.
  return {
    ...Object.fromEntries(Object.entries(detail).filter(([, v]) => v)),
    city,
    state,
    municipalityCode,
  };
}

function hashPayload(payload: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      );
    return value;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(payload)))
    .digest('hex');
}

/** Makes the emitted invoice the substitute of an authorized one. */
export interface InvoiceSubstitution {
  invoiceId: string;
  description: string;
}

/** Test invoices one tenant may have waiting in the shared test queues at once. */
export const TEST_QUEUE_PENDING_LIMIT = 200;

@Injectable()
export class InvoiceService {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    @Inject(INVOICE_REPOSITORY)
    private readonly invoiceRepo: IInvoiceRepository,
    @Inject(INVOICE_EVENT_REPOSITORY)
    private readonly eventRepo: IInvoiceEventRepository,
    @Inject(DOCUMENT_STORAGE)
    private readonly documentStorage: IDocumentStorage,
    private readonly companyService: CompanyService,
    private readonly certificateService: CertificateService,
    private readonly queueService: BullmqQueueService,
    private readonly lifecycle: InvoiceLifecycleService,
    private readonly quotaService: QuotaService,
    private readonly intake: InvoiceIntakeService,
    private readonly webhooks: InvoiceWebhookPublisher,
    private readonly providers: NfseProviderFactory,
    private readonly audit: AccountAuditRecorder,
    private readonly downloadLinks: DownloadLinkService,
    @Optional() private readonly rateLimiter?: RedisRateLimiter,
  ) {}

  async emit(
    dto: CreateInvoiceDto,
    tenantId: string,
    authContext: AuthContext,
    idempotencyKeyHeader?: string,
  ): Promise<Invoice> {
    return this.emitInEnvironment(
      dto,
      tenantId,
      executionEnvironment(authContext),
      idempotencyKeyHeader,
    );
  }

  /** Same as `emit` for callers that have no user session (integrations). */
  async emitInEnvironment(
    dto: CreateInvoiceDto,
    tenantId: string,
    environment: ExecutionEnvironment,
    idempotencyKeyHeader?: string,
    substitution?: InvoiceSubstitution,
    requestedBy?: InvoiceRequester,
  ): Promise<Invoice> {
    const prepared = await this.prepareEmissionInEnvironment(
      dto,
      tenantId,
      environment,
      idempotencyKeyHeader,
      substitution,
      requestedBy,
    );
    if (prepared.kind === 'replay') return prepared.invoice;
    const { invoice, event, requestHash } = prepared;

    // The test queues are shared and free: one tenant cannot keep them full for everybody else.
    if (
      environment === 'test' &&
      (await this.invoiceRepo.countQueued(tenantId, 'test')) >=
        TEST_QUEUE_PENDING_LIMIT
    )
      throw new HttpException(
        {
          code: 'TEST_QUEUE_BUSY',
          message: `You already have ${TEST_QUEUE_PENDING_LIMIT} test invoices waiting; try again in a moment`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const quota =
      environment === 'live'
        ? await this.quotaService.getStatus(tenantId)
        : undefined;
    if (quota?.reason === QuotaExceededReason.PLAN_BLOCKED)
      throw new QuotaExceededError(quota.reason, {});
    const dailyLimit = quota?.dailyLimit ?? null;
    try {
      await this.lifecycle.submit(invoice, event, dailyLimit);
    } catch (error) {
      if (
        idempotencyKeyHeader &&
        (error as { code?: string }).code === '23505'
      ) {
        const winner = await this.invoiceRepo.findByIdempotencyKey(
          idempotencyKeyHeader,
          tenantId,
          environment,
        );
        if (winner?.toSnapshot().requestHash === requestHash) {
          return winner;
        }
        throw new IdempotencyConflictError(idempotencyKeyHeader);
      }
      throw error;
    }

    this.logger.log(
      `Invoice ${invoice.id} emitted for company ${invoice.companyId}`,
    );
    await recordSafely(this.audit, {
      tenantId,
      environment,
      action: substitution ? 'invoice.substituted' : 'invoice.issued',
      target: this.auditTarget(invoice),
      metadata: substitution
        ? { substitutes_invoice_id: substitution.invoiceId }
        : {
            amount: invoice.amount,
            ...(invoice.nfseNumber !== null
              ? { number: invoice.nfseNumber }
              : {}),
          },
    });
    return invoice;
  }

  private auditTarget(invoice: Invoice) {
    return {
      type: 'invoice' as const,
      id: invoice.id,
      label: invoice.customerSnapshot?.name ?? 'Consumidor',
    };
  }

  private auditCancelled(invoice: Invoice, environment: ExecutionEnvironment) {
    return recordSafely(this.audit, {
      tenantId: invoice.tenantId,
      environment,
      action: 'invoice.cancelled',
      target: this.auditTarget(invoice),
      metadata:
        invoice.nfseNumber !== null ? { number: invoice.nfseNumber } : {},
    });
  }

  /**
   * Everything `emit` does before writing: idempotency lookup, fiscal
   * validation, company/certificate checks and building the queued invoice
   * with its event. Nothing is persisted.
   */
  async prepareEmission(
    dto: CreateInvoiceDto,
    tenantId: string,
    authContext: AuthContext,
    idempotencyKeyHeader?: string,
  ): Promise<PreparedEmission> {
    return this.prepareEmissionInEnvironment(
      dto,
      tenantId,
      executionEnvironment(authContext),
      idempotencyKeyHeader,
    );
  }

  async prepareEmissionInEnvironment(
    dto: CreateInvoiceDto,
    tenantId: string,
    environment: ExecutionEnvironment,
    idempotencyKeyHeader?: string,
    substitution?: InvoiceSubstitution,
    /** Who asked; defaults to the actor of the current request, or the system when there is none. */
    requestedBy?: InvoiceRequester,
  ): Promise<PreparedEmission> {
    // `@IsDateString` accepts forms `Date` cannot parse (2026-W53, 2026-366): fail as validation, not as a crash.
    const competence = new Date(dto.competenceDate);
    if (Number.isNaN(competence.getTime()))
      throw new FiscalValidationError([
        {
          field: 'competenceDate',
          code: 'invalid_date',
          message: 'competenceDate must be a valid date',
        },
      ]);

    // Hash computed on ORIGINAL request body (before normalization).
    const requestHash = hashPayload({
      ...dto,
      competenceDate: competence.toISOString().slice(0, 10),
      email: { send: dto.email ?? false },
    });

    // 1. Validate idempotency if key provided
    if (idempotencyKeyHeader) {
      const existing = await this.invoiceRepo.findByIdempotencyKey(
        idempotencyKeyHeader,
        tenantId,
        environment,
      );

      if (existing) {
        const existingPayloadHash = existing.toSnapshot().requestHash;
        const newPayloadHash = requestHash;

        if (existingPayloadHash === newPayloadHash) {
          this.logger.log(
            `Idempotent request for key: ${idempotencyKeyHeader}`,
          );
          return { kind: 'replay', invoice: existing };
        } else {
          throw new IdempotencyConflictError(idempotencyKeyHeader);
        }
      }
    }

    // 2. Fiscal validation + normalization via domain service
    // Throws FiscalValidationError (→ 422 with code + details) on failure.
    const { normalized } = await this.intake.prepare(
      dto,
      tenantId,
      environment,
    );

    // 3. Ensure company is ready. Everything that reaches the Sefin (live, and test unless it is simulated)
    // is signed with the company's certificate.
    if (!this.providers.isSimulated(environment)) {
      await this.companyService.ensureReady(
        normalized.companyId,
        tenantId,
        environment,
      );
      await this.certificateService.getActive(
        normalized.companyId,
        tenantId,
        environment,
      );
    }

    // 4. Build the invoice with normalized values (not persisted here)
    const invoice = Invoice.create(
      {
        environment,
        requestHash,
        substitution,
        scheduledFor: normalized.scheduledFor,
        email: { send: normalized.emailSend },
        requestedBy: requestedBy ?? requesterOfCurrentRequest(),
        companyId: normalized.companyId,
        externalId: normalized.externalId,
        customer: normalized.customer
          ? {
              taxId: normalized.customer.taxId,
              name: normalized.customer.name,
              email: normalized.customer.email,
              // No address informed: store none, never a placeholder.
              address: customerAddressSnapshot(normalized.customer.address),
              foreign: normalized.customer.foreign,
            }
          : null,
        service: {
          description: normalized.service.description ?? '',
          code: normalized.service.code,
          municipalityCode: normalized.service.municipalityCode,
          fiscal: normalized.service.fiscal,
          serviceProfileId: normalized.service.serviceProfileId,
          purchaseOrder: normalized.service.purchaseOrder,
          notes: normalized.service.notes,
          foreignTrade: normalized.service.foreignTrade,
        },
        amount: normalized.amount,
        discount: normalized.discount,
        deduction: normalized.deduction,
        competenceDate: normalized.competenceDate,
      },
      tenantId,
      idempotencyKeyHeader,
    );

    const event = InvoiceEvent.create(invoice.id, null, 'queued');
    return { kind: 'ready', invoice, event, requestHash };
  }

  async list(
    tenantId: string,
    query: ListInvoicesQuery,
    environment: ExecutionEnvironment = 'test',
  ): Promise<CursorPage<Invoice>> {
    const filters: ListInvoicesFilters = {
      environment,
      companyId: query.companyId,
      status: query.status,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      externalId: query.externalId,
      customerTaxId: query.customerTaxId,
      origin: query.origin,
    };

    return this.invoiceRepo.listPage(tenantId, filters, query);
  }

  async findById(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<Invoice> {
    const invoice = await this.invoiceRepo.findByIdAndTenantId(
      id,
      tenantId,
      environment,
    );
    if (!invoice) {
      throw new InvoiceNotFoundError(id);
    }
    return invoice;
  }

  /** Local for a queued invoice; otherwise requests the fiscal event and returns `cancelling`. */
  async cancel(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    input: CancelInvoiceDto,
  ): Promise<Invoice> {
    const invoice = await this.findById(id, tenantId, environment);
    if (invoice.status === 'cancelling' || invoice.status === 'cancelled')
      return invoice;
    if (invoice.status === 'processing')
      return this.cancelWhileProcessing(
        invoice,
        cancellationReason(input.reason, input.description),
        input,
        environment,
      );
    if (invoice.status === 'authorized')
      await this.assertNoteMatchesEnvironment(invoice, 'cancelar');
    const fiscal = invoice.status !== 'queued';
    const event = invoice.requestCancellation(
      cancellationReason(input.reason, input.description),
    );
    let applied: boolean;
    try {
      applied = await this.lifecycle.transition(
        invoice,
        event,
        fiscal ? cancellationMessage(invoice, event) : undefined,
      );
    } catch (error: unknown) {
      if (!(error instanceof ConcurrentInvoiceTransitionError)) throw error;
      return this.currentAfterLostRace(id, tenantId, environment, input);
    }
    if (!applied)
      return this.currentAfterLostRace(id, tenantId, environment, input);
    if (!fiscal)
      await this.webhooks.publish(invoice, 'nfse.invoice.cancelled', {
        reason: input.reason,
      });
    await this.auditCancelled(invoice, environment);
    return invoice;
  }

  /**
   * Cancels a scheduled invoice only while its issuance has not started. Unlike `cancel`, losing
   * the race to the worker changes nothing: no intent is registered and nothing goes to the Sefin.
   * True when the note never went out and never will.
   */
  async cancelScheduledBeforeIssue(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    input: CancelInvoiceDto,
  ): Promise<boolean> {
    const invoice = await this.findById(id, tenantId, environment);
    if (!invoice.toSnapshot().scheduledFor) return false;
    if (invoice.status !== 'queued') return neverWentOut(invoice);
    const event = invoice.requestCancellation(
      cancellationReason(input.reason, input.description),
    );
    let applied = false;
    try {
      // Locks the row and requires it to still be queued.
      applied = await this.lifecycle.transition(invoice, event);
    } catch (error: unknown) {
      if (!(error instanceof ConcurrentInvoiceTransitionError)) throw error;
    }
    if (!applied)
      return neverWentOut(await this.findById(id, tenantId, environment));
    await this.webhooks.publish(invoice, 'nfse.invoice.cancelled', {
      reason: input.reason,
    });
    await this.auditCancelled(invoice, environment);
    return true;
  }

  /**
   * The Sefin only takes an event (cancel, substitute) in the environment of the note. A note whose
   * `tpAmb` differs from the invoice's environment (e.g. a Produção Restrita note on a live invoice)
   * would be refused with E0803, so it is refused here with a clear text. A note we cannot read
   * does not block: the Sefin remains the judge.
   */
  async assertNoteMatchesEnvironment(
    invoice: Invoice,
    action: 'cancelar' | 'substituir',
  ): Promise<void> {
    let tpAmb: '1' | '2' | null;
    try {
      tpAmb = noteTpAmb(
        await this.documentStorage.getXml(
          invoice.tenantId,
          invoice.id,
          invoice.storageEnvironment,
        ),
      );
    } catch {
      return;
    }
    if (!tpAmb || tpAmb === tpAmbOf(invoice.environment)) return;
    const live = invoice.environment === 'live';
    throw new UnprocessableEntityException({
      code: 'INVOICE_NOTE_ENVIRONMENT_MISMATCH',
      message: live
        ? `Não é possível ${action} esta nota: o XML guardado é de uma nota de teste (Produção Restrita), sem valor fiscal, e não de uma nota de produção. Fale com o suporte.`
        : `Não é possível ${action} esta nota: o XML guardado é de uma nota de produção e esta nota é de teste. Fale com o suporte.`,
    });
  }

  /**
   * Records the intent to cancel on an invoice still being issued: no transition,
   * outbox or webhook. The worker applies it when the Sefin authorizes. The reason
   * is validated here because the repository and `transition()` trust it.
   */
  private async cancelWhileProcessing(
    invoice: Invoice,
    reason: CancellationReason,
    input: CancelInvoiceDto,
    environment: ExecutionEnvironment,
  ): Promise<Invoice> {
    if (invoice.hasPendingCancellation) return invoice;
    invoice.registerPendingCancellation(reason); // validates 15-255 first
    const requestedAt = invoice.cancellationRequestedAt as Date;
    const written = await this.invoiceRepo.registerCancellationIntent(
      invoice.id,
      invoice.tenantId,
      { code: reason.code, description: reason.description, requestedAt },
    );
    if (written) {
      await this.auditCancelled(invoice, environment);
      return invoice;
    }
    return this.currentAfterLostRace(
      invoice.id,
      invoice.tenantId,
      environment,
      input,
    );
  }

  /**
   * Lost a race: another request already cancelled it (return that state), the
   * worker authorized it (cancel fiscally), the worker took a queued one (register
   * the intent) or it is not cancellable (409).
   */
  private async currentAfterLostRace(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    input: CancelInvoiceDto,
  ): Promise<Invoice> {
    const current = await this.findById(id, tenantId, environment);
    if (current.status === 'cancelling' || current.status === 'cancelled')
      return current;
    if (current.status === 'authorized')
      return this.cancel(id, tenantId, environment, input);
    if (current.status === 'processing') {
      if (current.hasPendingCancellation) return current;
      const supplied = cancellationReason(input.reason, input.description);
      return this.cancelWhileProcessing(
        current,
        {
          code: supplied.code,
          description:
            supplied.description ??
            DEFAULT_CANCELLATION_DESCRIPTION[supplied.code],
        },
        input,
        environment,
      );
    }
    throw new InvoiceNotCancellableError(current.status);
  }

  /**
   * The file is written shortly after the authorization. When the storage says it is not there, tell the
   * caller to wait (409) or that it is missing (404) instead of a 500. Any other failure goes on as it is.
   */
  private missingDocument(error: unknown, invoice: Invoice): unknown {
    if ((error as { name?: string } | null)?.name !== 'NoSuchKey') return error;
    return invoice.documentsReadyAt
      ? new NotFoundException({
          code: 'DOCUMENT_NOT_AVAILABLE',
          message:
            'The file is not available (arquivo não está disponível). If it persists, contact support.',
        })
      : new ConflictException({
          code: 'DOCUMENTS_NOT_READY',
          message:
            'The file is still being prepared (arquivo ainda está sendo preparado). Try again in a few seconds.',
        });
  }

  async getXml(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<string> {
    const invoice = await this.findById(id, tenantId, environment);

    if (!invoice.wasAuthorized) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_AVAILABLE',
        message: 'XML not available for non-authorized invoice',
      });
    }

    try {
      return await this.documentStorage.getXml(
        tenantId,
        id,
        invoice.storageEnvironment,
      );
    } catch (e) {
      throw this.missingDocument(e, invoice);
    }
  }

  async getPdf(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<Buffer> {
    const invoice = await this.findById(id, tenantId, environment);

    if (!invoice.wasAuthorized) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_AVAILABLE',
        message: 'PDF not available for non-authorized invoice',
      });
    }

    try {
      return await this.documentStorage.getPdf(
        tenantId,
        id,
        invoice.storageEnvironment,
      );
    } catch (e) {
      throw this.missingDocument(e, invoice);
    }
  }

  async getEventsPage(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment,
    options: CursorQuery,
  ): Promise<CursorPage<InvoiceEvent>> {
    // First ensure the invoice exists and belongs to tenant
    await this.findById(id, tenantId, environment);
    return this.eventRepo.listPage(id, tenantId, options);
  }

  async getEvents(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<InvoiceEvent[]> {
    // First ensure the invoice exists and belongs to tenant
    await this.findById(id, tenantId, environment);
    return this.eventRepo.findByInvoiceId(id, tenantId);
  }

  async getDownloadUrl(
    id: string,
    tenantId: string,
    format: DocumentFormat,
    environment: ExecutionEnvironment = 'test',
  ): Promise<{
    url: string;
    expiresAt: Date;
    fileName: string;
    mimeType: string;
  }> {
    let invoice: Invoice;
    try {
      invoice = await this.findById(id, tenantId, environment);
    } catch (e) {
      if (e instanceof InvoiceNotFoundError) {
        throw new NotFoundException({
          code: 'INVOICE_NOT_FOUND',
          message: e.message,
        });
      }
      throw e;
    }

    if (!invoice.wasAuthorized || !invoice.documentsReadyAt) {
      throw new ConflictException({
        code: 'DOCUMENTS_NOT_READY',
        message: 'Documents not ready',
      });
    }

    const snapshot = invoice.toSnapshot();
    const fileName = `nfse-${snapshot.nfseNumber}.${format}`;

    try {
      // A signed URL for a file that is not there only answers 404 later: say it now.
      if (
        !(await this.documentStorage.exists(
          tenantId,
          id,
          format,
          invoice.storageEnvironment,
        ))
      )
        throw new NotFoundException({
          code: 'DOCUMENT_NOT_AVAILABLE',
          message:
            'The file is not available yet (arquivo ainda não está disponível). Try again in a moment; if it persists, contact support.',
        });
      const result = await this.documentStorage.getSignedUrl(
        tenantId,
        id,
        format,
        {
          fileName,
          expiresInSeconds: 3600,
        },
        invoice.storageEnvironment,
      );
      return {
        url: result.url,
        expiresAt: result.expiresAt,
        fileName: result.fileName,
        mimeType: result.mimeType,
      };
    } catch (e) {
      if (e instanceof NotFoundException) throw e;
      throw new ServiceUnavailableException({
        code: 'STORAGE_UNAVAILABLE',
        message: 'Storage unavailable',
      });
    }
  }

  /** At most EMAIL_LIMIT_PER_MINUTE e-mails queued per tenant per minute, whatever the entry point. */
  private async chargeEmailBudget(tenantId: string): Promise<void> {
    if (!this.rateLimiter) return;
    const result = await this.rateLimiter.check(`invoice-email:${tenantId}`, {
      max: EMAIL_LIMIT_PER_MINUTE,
      windowMs: 60_000,
    });
    if (!result.allowed)
      throw new HttpException(
        { code: 'ERROR_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
        429,
      );
  }

  async requestEmail(
    id: string,
    tenantId: string,
    idempotencyKey?: string,
    environment: ExecutionEnvironment = 'test',
    toEmail?: string,
    regenerateLink = false,
  ): Promise<{ emailId: string; status: string }> {
    let invoice: Invoice;
    try {
      invoice = await this.findById(id, tenantId, environment);
    } catch (e) {
      if (e instanceof InvoiceNotFoundError) {
        throw new NotFoundException({
          code: 'INVOICE_NOT_FOUND',
          message: e.message,
        });
      }
      throw e;
    }

    if (invoice.status === 'cancelling' || invoice.status === 'cancelled') {
      throw new ConflictException({
        code: 'INVOICE_CANCELLED_NO_EMAIL',
        message: 'Invoice is cancelled; e-mail is not available',
      });
    }

    if (invoice.status !== 'authorized' || !invoice.documentsReadyAt) {
      throw new ConflictException({
        code: 'DOCUMENTS_NOT_READY',
        message: 'Documents not ready',
      });
    }

    const snapshot = invoice.toSnapshot();
    const customerEmail = toEmail ?? snapshot.customerSnapshot?.email;

    if (!customerEmail) {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_EMAIL_MISSING',
        message: 'Customer has no email',
      });
    }

    // Validate idempotency key format if provided
    if (idempotencyKey && !/^[A-Za-z0-9_-]{1,64}$/.test(idempotencyKey)) {
      throw new UnprocessableEntityException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Invalid idempotency key format',
      });
    }

    const emailId =
      idempotencyKey ?? `inv_${Date.now()}_${randomUUID().split('-')[0]}`;

    const jobId = `email-resend-${id}-${emailId}`;
    if (idempotencyKey) {
      // A test job queued before the split may still sit in the old shared queue.
      const found = await Promise.all(
        queuesHolding('nfse-email', environment).map((name) =>
          this.queueService.getQueue(name).getJob(jobId),
        ),
      );
      const existing = found.find(Boolean);
      if (existing)
        return { emailId, status: invoice.lastEmailStatus ?? 'queued' };
    }

    // Here, not only on the HTTP route, so every way in (API, MCP) shares the same budget.
    await this.chargeEmailBudget(tenantId);

    // The e-mail about to be queued carries a new link (the worker makes it); the old one stops working.
    if (regenerateLink)
      await this.downloadLinks.revoke({
        tenantId,
        kind: 'nfse',
        invoiceId: id,
      });

    await this.invoiceRepo.updateEmailStatus(id, tenantId, 'queued');

    await this.queueService.add(
      queueFor('nfse-email', environment),
      'deliver',
      { invoiceId: id, tenantId, ...(toEmail ? { toEmail } : {}) },
      {
        idempotencyKey: jobId,
        attempts: 3,
        backoffMs: 5_000,
        ...QUEUE_RETENTION['nfse-email'],
      },
    );

    await recordSafely(this.audit, {
      tenantId,
      environment,
      action: 'invoice.email_resent',
      target: this.auditTarget(invoice),
    });

    return { emailId, status: 'queued' };
  }

  async getStatus(
    id: string,
    tenantId: string,
    environment: ExecutionEnvironment = 'test',
  ): Promise<{ status: InvoiceStatus; error?: string }> {
    const invoice = await this.findById(id, tenantId, environment);
    return {
      status: invoice.status,
      error:
        invoice.status === 'rejected' || invoice.status === 'failed'
          ? (invoice.toSnapshot().lastErrorMessage ?? undefined)
          : undefined,
    };
  }
}
