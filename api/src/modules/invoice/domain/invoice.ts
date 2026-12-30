import type { ForeignCustomer } from './foreign-customer';
import type { ForeignTrade } from './foreign-trade';
import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';
import { randomUUID } from 'crypto';
import {
  EMISSION_IN_PROGRESS_STATUSES,
  InvoiceStatus,
  VALID_TRANSITIONS,
} from './invoice-status';
import { buildInvoiceState, type InvoiceState } from './invoice-state';
import { InvoiceEvent } from './invoice-event';
import {
  InvalidInvoiceTransitionError,
  InvoiceNotCancellableError,
} from './errors';
import {
  cancellationReason,
  assertFiscalCancellationReason,
  type CancellationReason,
  type CancellationReasonCode,
} from './cancellation-reason';
import type { PortalFlag } from './portal-flag';
import type { ServiceFiscalInput } from './fiscal/normalized-invoice';

export type LastEmailStatus = 'queued' | 'sent' | 'failed';

export interface CustomerSnapshot {
  /** Absent for anonymous consumers (no tomador document). */
  taxId?: string;
  name: string;
  email?: string;
  address?: {
    /** Absent when the customer address was not informed. */
    street?: string;
    number?: string;
    complement?: string;
    district?: string;
    zip?: string;
    /** IBGE code of the customer city (DPS cMun). */
    cityCode?: string;
    city?: string;
    state?: string;
    country?: string;
    /** Incidence municipality (7 digits) when explicitly informed. */
    municipalityCode?: string;
  };
  /** Customer outside Brazil (DPS NIF or cNaoNIF, with the address abroad). */
  foreign?: ForeignCustomer;
}

export interface ServiceSnapshot {
  description: string;
  code: string;
  municipalityCode: string;
  fiscal?: ServiceFiscalInput;
  serviceProfileId?: string;
  /** Customer purchase order (DPS `serv/infoCompl/xPed`). */
  purchaseOrder?: string;
  /** Complementary information (DPS `serv/infoCompl/xInfComp`). */
  notes?: string;
  /** Foreign trade data (DPS `serv/comExt`). */
  foreignTrade?: ForeignTrade;
}

export interface TaxSnapshot {
  // Extensible tax calculation snapshots
  [key: string]: unknown;
}

export interface InvoiceProps {
  id: string;
  companyId: string;
  tenantId: string;
  environment?: ExecutionEnvironment;
  documentKeyVersion?: number;
  requestHash?: string | null;
  externalId: string | null;
  idempotencyKey: string | null;
  status: InvoiceStatus;
  /** Null for anonymous consumer invoices (tomador omitted). */
  customerSnapshot: CustomerSnapshot | null;
  serviceSnapshot: ServiceSnapshot;
  taxSnapshot: TaxSnapshot;
  amount: number;
  /** Unconditional discount applied to `amount`, 2 decimals. */
  discount?: number;
  /** Issuer-declared deduction from the ISS base, 2 decimals (DPS `vDedRed/vDR`). */
  deduction?: number;
  /** Set on a substitute: the invoice it replaces once the Sefin authorizes it. */
  substitutesInvoiceId?: string | null;
  /** Why the original is being substituted (DPS `subst/xMotivo`, 15 to 255 characters). */
  substitutionDescription?: string | null;
  currency: string;
  competenceDate: Date;
  scheduledFor?: Date | null;
  dpsId: string | null;
  dpsSeries: string | null;
  dpsNumber: number | null;
  accessKey: string | null;
  nfseNumber: number | null;
  fiscalProvider: string;
  fiscalSchemaVersion: string;
  issuedAt: Date | null;
  authorizedAt: Date | null;
  emailSnapshot?: {
    send?: boolean;
  };
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  lastErrorProvider: string | null;
  documentsReadyAt: Date | null;
  lastEmailStatus: LastEmailStatus | null;
  lastEmailSentAt: Date | null;
  cancellationReason?: CancellationReasonCode | null;
  cancellationDescription?: string | null;
  cancelledAt?: Date | null;
  cancellationRequestedAt?: Date | null;
  /** What the national portal reported after authorization; written only by the portal sync. */
  portalFlag?: PortalFlag | null;
  /** The certificate that signed the last attempt that reached the government (null: none yet, or a simulated note). */
  signingCertificateId?: string | null;
  /** The certificate that signed the cancellation event. */
  cancellationCertificateId?: string | null;
  /** Who asked for the invoice: the user or API key of the request, the schedule's creator, the integration connection. */
  requestedBy?: InvoiceRequester | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InvoiceRequester = {
  type: 'user' | 'agent' | 'api_key' | 'schedule' | 'system';
  id: string | null;
};

export interface CreateInvoiceInput {
  companyId: string;
  environment?: ExecutionEnvironment;
  requestHash?: string;
  externalId?: string;
  /** Null for anonymous consumer invoices. */
  customer: CustomerSnapshot | null;
  service: {
    description: string;
    code: string;
    municipalityCode: string;
    fiscal?: ServiceFiscalInput;
    serviceProfileId?: string;
    purchaseOrder?: string;
    notes?: string;
    foreignTrade?: ForeignTrade;
  };
  amount: number;
  discount?: number;
  deduction?: number;
  /** Makes this invoice the substitute of an authorized one. */
  substitution?: { invoiceId: string; description: string };
  competenceDate: Date;
  scheduledFor?: Date;
  email?: {
    send?: boolean;
  };
  requestedBy?: InvoiceRequester;
}

const REQUESTER_LABEL: Record<InvoiceRequester['type'], string> = {
  user: 'Usuário',
  agent: 'Agente',
  api_key: 'Chave de API',
  schedule: 'Agendamento',
  system: 'Sistema',
};

/** Discarded without ever being authorized: rejected, failed or cancelled before going out. */
export function neverWentOut(
  invoice: Pick<Invoice, 'status' | 'toSnapshot'>,
): boolean {
  return discardedUnauthorized(
    invoice.status,
    invoice.toSnapshot().authorizedAt,
  );
}

/** Same rule as `neverWentOut`, for a row read without rebuilding the invoice. */
export function discardedUnauthorized(
  status: InvoiceStatus,
  authorizedAt: Date | null | undefined,
): boolean {
  return ['rejected', 'failed', 'cancelled'].includes(status) && !authorizedAt;
}

/**
 * Statuses `InvoiceService.cancel` accepts: queued, authorized and processing are cancelled (or the
 * request registered); cancelling and cancelled answer as they are. Anything else is a 409.
 */
export function assertInvoiceCancellable(status: InvoiceStatus): void {
  if (
    !['queued', 'authorized', 'processing', 'cancelling', 'cancelled'].includes(
      status,
    )
  )
    throw new InvoiceNotCancellableError(status);
}

export class Invoice {
  private constructor(private readonly props: InvoiceProps) {}

  static create(
    input: CreateInvoiceInput,
    tenantId: string,
    idempotencyKey?: string,
  ): Invoice {
    const now = new Date();
    return new Invoice({
      id: randomUUID(),
      companyId: input.companyId,
      tenantId,
      environment: input.environment ?? 'test',
      documentKeyVersion: 2,
      requestHash: input.requestHash ?? null,
      externalId: input.externalId ?? null,
      idempotencyKey: idempotencyKey ?? null,
      status: 'queued',
      customerSnapshot: input.customer
        ? {
            taxId: input.customer.taxId,
            name: input.customer.name,
            email: input.customer.email,
            address: input.customer.address,
            // Only present for a customer abroad, so other snapshots keep their shape.
            ...(input.customer.foreign
              ? { foreign: input.customer.foreign }
              : {}),
          }
        : null,
      serviceSnapshot: {
        description: input.service.description,
        code: input.service.code,
        municipalityCode: input.service.municipalityCode,
        fiscal: input.service.fiscal,
        serviceProfileId: input.service.serviceProfileId,
        // Only present when informed, so older invoices keep the same snapshot shape.
        ...(input.service.purchaseOrder !== undefined
          ? { purchaseOrder: input.service.purchaseOrder }
          : {}),
        ...(input.service.notes !== undefined
          ? { notes: input.service.notes }
          : {}),
        ...(input.service.foreignTrade !== undefined
          ? { foreignTrade: input.service.foreignTrade }
          : {}),
      },
      taxSnapshot: {},
      emailSnapshot: input.email ? { send: input.email.send } : undefined,
      amount: input.amount,
      discount: input.discount,
      deduction: input.deduction,
      substitutesInvoiceId: input.substitution?.invoiceId ?? null,
      substitutionDescription: input.substitution?.description ?? null,
      currency: 'BRL',
      competenceDate: input.competenceDate,
      scheduledFor: input.scheduledFor ?? null,
      dpsId: null,
      dpsSeries: null,
      dpsNumber: null,
      accessKey: null,
      nfseNumber: null,
      fiscalProvider: 'national',
      fiscalSchemaVersion: 'v2_02',
      issuedAt: null,
      authorizedAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      lastErrorProvider: null,
      signingCertificateId: null,
      cancellationCertificateId: null,
      requestedBy: input.requestedBy ?? null,
      documentsReadyAt: null,
      lastEmailStatus: null,
      lastEmailSentAt: null,
      cancellationReason: null,
      cancellationDescription: null,
      cancelledAt: null,
      cancellationRequestedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: InvoiceProps): Invoice {
    return new Invoice(props);
  }

  get id(): string {
    return this.props.id;
  }

  get environment(): ExecutionEnvironment {
    return this.props.environment ?? 'test';
  }

  get storageEnvironment(): ExecutionEnvironment | undefined {
    return this.props.documentKeyVersion === 1 ? undefined : this.environment;
  }

  /** True when the id changed, so the caller writes it only when needed. */
  recordSigningCertificate(certificateId: string): boolean {
    if (this.props.signingCertificateId === certificateId) return false;
    this.props.signingCertificateId = certificateId;
    return true;
  }

  recordCancellationCertificate(certificateId: string): boolean {
    if (this.props.cancellationCertificateId === certificateId) return false;
    this.props.cancellationCertificateId = certificateId;
    return true;
  }

  setDpsId(id: string): void {
    this.props.dpsId = id;
  }

  get scheduledFor(): Date | null {
    return this.props.scheduledFor ?? null;
  }

  get status(): InvoiceStatus {
    return this.props.status;
  }

  get dpsNumber(): number | null {
    return this.props.dpsNumber;
  }

  get accessKey(): string | null {
    return this.props.accessKey;
  }

  get companyId(): string {
    return this.props.companyId;
  }

  get tenantId(): string {
    return this.props.tenantId;
  }

  get externalId(): string | null {
    return this.props.externalId;
  }

  get idempotencyKey(): string | null {
    return this.props.idempotencyKey;
  }

  get emailSnapshot(): InvoiceProps['emailSnapshot'] {
    return this.props.emailSnapshot;
  }

  get documentsReadyAt(): Date | null {
    return this.props.documentsReadyAt;
  }

  /** Fiscal status, documents and email state in one consistent view. */
  get state(): InvoiceState {
    return buildInvoiceState({
      status: this.props.status,
      documentsReady: this.props.documentsReadyAt !== null,
      emailRequested: Boolean(this.props.emailSnapshot?.send),
      emailStatus: this.props.lastEmailStatus,
    });
  }

  get lastEmailStatus(): LastEmailStatus | null {
    return this.props.lastEmailStatus;
  }

  get lastEmailSentAt(): Date | null {
    return this.props.lastEmailSentAt;
  }

  get nfseNumber(): number | null {
    return this.props.nfseNumber;
  }

  get customerSnapshot(): CustomerSnapshot | null {
    return this.props.customerSnapshot;
  }

  get cancellationReason(): CancellationReason | null {
    const code = this.props.cancellationReason;
    return code
      ? { code, description: this.props.cancellationDescription ?? null }
      : null;
  }

  get cancellationRequestedAt(): Date | null {
    return this.props.cancellationRequestedAt ?? null;
  }

  /** A cancellation was requested while the emission is still unresolved. */
  get hasPendingCancellation(): boolean {
    return (
      this.cancellationRequestedAt !== null &&
      EMISSION_IN_PROGRESS_STATUSES.includes(this.props.status)
    );
  }

  get cancelledAt(): Date | null {
    return this.props.cancelledAt ?? null;
  }

  /** True once the Sefin authorized it, even if later cancelled: documents exist. */
  get wasAuthorized(): boolean {
    return this.props.authorizedAt !== null;
  }

  get discount(): number | undefined {
    return this.props.discount;
  }

  get deduction(): number | undefined {
    return this.props.deduction;
  }

  get substitutesInvoiceId(): string | null {
    return this.props.substitutesInvoiceId ?? null;
  }

  get substitutionDescription(): string | null {
    return this.props.substitutionDescription ?? null;
  }

  get amount(): number {
    return this.props.amount;
  }

  transitionTo(newStatus: InvoiceStatus, reason?: string): InvoiceEvent {
    const validTargets = VALID_TRANSITIONS[this.props.status];
    if (!validTargets.includes(newStatus)) {
      throw new InvalidInvoiceTransitionError(this.props.status, newStatus);
    }
    const event = InvoiceEvent.create(
      this.props.id,
      this.props.status,
      newStatus,
      reason,
    );
    this.props.status = newStatus;
    this.props.updatedAt = new Date();
    return event;
  }

  /**
   * The DPS number turned out to be used by another note: forget it (it stays burned in the
   * sequence) so a new one is reserved, and drop the error it left.
   */
  resetDpsForRenumbering(): void {
    this.props.dpsId = null;
    this.props.dpsSeries = null;
    this.props.dpsNumber = null;
    this.clearLastError();
    this.props.updatedAt = new Date();
  }

  setDpsInfo(series: string, number: number): void {
    this.props.dpsId = randomUUID();
    this.props.dpsSeries = series;
    this.props.dpsNumber = number;
    this.props.updatedAt = new Date();
  }

  /**
   * `processedAt` is the portal's own processing time (dhProc); without it the moment we learned of
   * the authorization is used. Any error left by an earlier attempt is dropped: the note is authorized.
   */
  setAuthorized(
    accessKey: string,
    nfseNumber: number,
    processedAt?: Date | null,
  ): void {
    const now = new Date();
    const at =
      processedAt && !Number.isNaN(processedAt.getTime()) ? processedAt : now;
    this.props.accessKey = accessKey;
    this.props.nfseNumber = nfseNumber;
    this.props.authorizedAt = at;
    this.props.issuedAt = at;
    this.clearLastError();
    this.props.updatedAt = now;
  }

  setRejected(
    errorCode: string,
    errorMessage: string,
    providerMessage?: string,
  ): void {
    this.props.lastErrorCode = errorCode;
    this.props.lastErrorMessage = errorMessage;
    this.props.lastErrorProvider = providerMessage ?? null;
    this.props.updatedAt = new Date();
  }

  setReconciliationRequired(reason: string): void {
    this.props.lastErrorMessage = reason;
    this.props.updatedAt = new Date();
  }

  setProcessing(): void {
    this.props.status = 'processing';
    this.props.updatedAt = new Date();
  }

  /** queued → cancelled (local) or authorized → cancelling (fiscal event). */
  requestCancellation(reason: CancellationReason): InvoiceEvent {
    if (this.props.status === 'queued') {
      this.recordCancellationReason(reason);
      const event = this.transitionTo('cancelled', 'Cancelled before emission');
      this.props.cancelledAt = event.createdAt;
      this.props.cancellationRequestedAt = event.createdAt;
      return event;
    }
    if (this.props.status === 'authorized') {
      assertFiscalCancellationReason(reason);
      this.recordCancellationReason(reason);
      this.clearLastError();
      const event = this.transitionTo('cancelling', 'Cancellation requested');
      this.props.cancellationRequestedAt = event.createdAt;
      return event;
    }
    throw new InvoiceNotCancellableError(this.props.status);
  }

  /** Records the intent to cancel while processing; no status change, no event. */
  registerPendingCancellation(reason: CancellationReason): void {
    if (this.props.status !== 'processing')
      throw new InvoiceNotCancellableError(this.props.status);
    assertFiscalCancellationReason(reason);
    this.recordCancellationReason(reason);
    this.props.cancellationRequestedAt = new Date();
    this.props.updatedAt = new Date();
  }

  discardPendingCancellation(): void {
    this.props.cancellationReason = null;
    this.props.cancellationDescription = null;
    this.props.cancellationRequestedAt = null;
    this.props.updatedAt = new Date();
  }

  /**
   * authorized → cancelled, without a cancellation event of our own: the Sefin cancelled this
   * NFS-e when it authorized the substitute.
   */
  markSubstituted(substituteInvoiceId: string): InvoiceEvent {
    if (this.props.status !== 'authorized')
      throw new InvalidInvoiceTransitionError(this.props.status, 'cancelled');
    this.recordCancellationReason(
      cancellationReason(
        'other',
        `Substituída pela nota ${substituteInvoiceId}`,
      ),
    );
    this.clearLastError();
    const event = this.transitionTo(
      'cancelled',
      `Substituted by invoice ${substituteInvoiceId}`,
    );
    this.props.cancelledAt = event.createdAt;
    return event;
  }

  /**
   * authorized → cancelled because the portal registered a cancellation Corvo did not ask for
   * (made on the portal's own site, by the municipality, or by a substitution done elsewhere).
   */
  markCancelledOnPortal(detail: string | null): InvoiceEvent {
    if (this.props.status !== 'authorized')
      throw new InvalidInvoiceTransitionError(this.props.status, 'cancelled');
    this.recordCancellationReason(
      cancellationReason(
        'other',
        detail ? `Cancelada no portal: ${detail}` : 'Cancelada no portal',
      ),
    );
    this.clearLastError();
    // The portal event type and its reason travel with the timeline entry, so the text is just the reason.
    const event = this.transitionTo('cancelled', detail ?? undefined);
    this.props.cancelledAt = event.createdAt;
    return event;
  }

  confirmCancellation(): InvoiceEvent {
    if (this.props.status !== 'cancelling')
      throw new InvalidInvoiceTransitionError(this.props.status, 'cancelled');
    this.clearLastError();
    const event = this.transitionTo('cancelled', 'NFS-e cancelled');
    this.props.cancelledAt = event.createdAt;
    return event;
  }

  rejectCancellation(errorCode: string, errorMessage: string): InvoiceEvent {
    if (this.props.status !== 'cancelling')
      throw new InvalidInvoiceTransitionError(this.props.status, 'authorized');
    this.setRejected(errorCode, errorMessage);
    return this.transitionTo(
      'authorized',
      `Cancellation rejected: ${errorMessage}`,
    );
  }

  /** Drops an error left by a previous (rejected) cancellation attempt. */
  private clearLastError(): void {
    this.props.lastErrorCode = null;
    this.props.lastErrorMessage = null;
    this.props.lastErrorProvider = null;
  }

  private recordCancellationReason(reason: CancellationReason): void {
    this.props.cancellationReason = reason.code;
    this.props.cancellationDescription = reason.description;
  }

  /** HTTP/MCP representation: the invoice fields at the top level, plus the derived states. */
  toJSON(): Omit<
    InvoiceProps,
    | 'requestHash'
    | 'signingCertificateId'
    | 'cancellationCertificateId'
    | 'requestedBy'
  > &
    Omit<InvoiceState, 'status'> & {
      type: 'nfse';
      certificate: { id: string } | null;
      authorizedBy: { type: string; label: string } | null;
    } {
    const {
      requestHash: _hash,
      signingCertificateId,
      cancellationCertificateId: _cancellationCertificateId,
      requestedBy,
      ...props
    } = this.toSnapshot();
    const { documentsStatus, emailStatus, stage } = this.state;
    // An authorized note with an error text but no error code carries a stale reconciliation
    // message (rows from before the error was cleared on authorization): never show it.
    // A rejected cancellation keeps its code, so it still shows.
    if (props.status === 'authorized' && props.lastErrorCode === null) {
      props.lastErrorMessage = null;
      props.lastErrorProvider = null;
    }
    return {
      type: 'nfse',
      ...props,
      documentsStatus,
      emailStatus,
      stage,
      certificate: signingCertificateId ? { id: signingCertificateId } : null,
      // Only the kind of requester and a label: the raw id of a user or key never leaves the API.
      authorizedBy: requestedBy
        ? { type: requestedBy.type, label: REQUESTER_LABEL[requestedBy.type] }
        : null,
    };
  }

  toSnapshot(): InvoiceProps {
    return { ...this.props };
  }
}
