import { createHash, createVerify, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { normalizeTaxID, parseCustomerTaxId } from '@/shared/tax-id';
import {
  ConnectorDataError,
  type Connector,
  type ConnectionView,
  type DeliveryAuth,
  type InboundRequest,
  type IntegrationEnvironment,
  type NormalizedCustomer,
  type NormalizedOperation,
  type OperationDelivery,
  type ParsedDelivery,
} from '../../domain/connector';
import { WooviClient } from './woovi.client';
import { WooviPublicKeyProvider } from './woovi-public-key.provider';

const PAID_EVENTS = new Set([
  'OPENPIX:CHARGE_COMPLETED',
  'OPENPIX:CHARGE_COMPLETED_NOT_SAME_CUSTOMER_PAYER',
]);

/** One installment (cycle charge) of a Pix Automático contract, paid. The first one of PAYMENT_ON_APPROVAL arrives the same way. */
const INSTALLMENT_PAID = 'PIX_AUTOMATIC_COBR_COMPLETED';

const REFUND_SENT = 'PIX_TRANSACTION_REFUND_SENT_CONFIRMED';
/** Deprecated by Woovi but documented with the charge in the payload, so it can name the sale directly. */
const REFUND_LEGACY = 'OPENPIX:TRANSACTION_REFUND_RECEIVED';

interface WooviTaxId {
  taxID?: string;
}
interface WooviCustomer {
  name?: string;
  email?: string;
  taxID?: string | WooviTaxId;
}
interface WooviWebhook {
  event?: string;
  evento?: string;
  charge?: {
    value?: unknown;
    correlationID?: string;
    transactionID?: string;
    updatedAt?: string;
    comment?: unknown;
    customer?: WooviCustomer;
  };
  pix?: {
    payer?: WooviCustomer;
    time?: string;
    transactionID?: string;
    endToEndId?: string;
    value?: unknown;
    partial?: boolean;
  };
  refundTransaction?: {
    value?: unknown;
    time?: string;
    createdAt?: string;
    endToEndId?: string;
    partial?: boolean;
  };
  originalTransaction?: { endToEndId?: string };
  /**
   * Pix Automático installment. The doc sample has `value`, `installmentNumber`, `createdAt` and a
   * `cobr` object (`identifierId`, `recurrencyId`, `endToEndId`); the globalIDs and the nested
   * `installment` are what Woovi has been seen to send too. It names no payer.
   */
  globalID?: string;
  value?: unknown;
  installmentNumber?: unknown;
  paymentSubscriptionGlobalID?: string;
  createdAt?: string;
  paymentDate?: string;
  customer?: WooviCustomer;
  installment?: {
    globalID?: string;
    value?: unknown;
    paymentSubscriptionGlobalID?: string;
  };
  cobr?: {
    identifierId?: string;
    recurrencyId?: string;
    endToEndId?: string;
    paymentDate?: string;
    value?: unknown;
  };
}

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** One id per installment: it is what keeps a redelivered webhook from issuing twice. */
function installmentIdOf(body: WooviWebhook): string | null {
  const direct =
    textOf(body.globalID) ??
    textOf(body.installment?.globalID) ??
    textOf(body.cobr?.identifierId) ??
    textOf(body.cobr?.endToEndId);
  if (direct) return direct;
  const contract = textOf(body.cobr?.recurrencyId);
  const number = body.installmentNumber;
  return contract && (typeof number === 'number' || typeof number === 'string')
    ? `${contract}:${number}`
    : null;
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function readBody(rawBody: Buffer): WooviWebhook {
  const parsed: unknown = JSON.parse(rawBody.toString('utf8'));
  if (!parsed || typeof parsed !== 'object')
    throw new ConnectorDataError('Woovi webhook body is not an object');
  return parsed;
}

function verifies(rawBody: Buffer, signature: string, publicKey: string) {
  try {
    return createVerify('sha256')
      .update(rawBody)
      .verify(publicKey, signature, 'base64');
  } catch {
    return false;
  }
}

function hasTaxId(customer: WooviCustomer | undefined): boolean {
  const raw =
    typeof customer?.taxID === 'string'
      ? customer.taxID
      : customer?.taxID?.taxID;
  return typeof raw === 'string' && raw.trim().length > 0;
}

/** The charge customer is the buyer; the Pix payer only fills in when the charge names no document. */
function buyerOf(body: WooviWebhook): WooviCustomer | undefined {
  const customer = body.charge?.customer;
  return hasTaxId(customer) || !hasTaxId(body.pix?.payer)
    ? customer
    : { ...body.pix?.payer, name: body.pix?.payer?.name ?? customer?.name };
}

function toCustomer(
  customer: WooviCustomer | undefined,
): NormalizedCustomer | null {
  if (!customer) return null;
  const raw =
    typeof customer.taxID === 'string' ? customer.taxID : customer.taxID?.taxID;
  const masked = raw?.includes('*') ?? false;
  return {
    name: customer.name ?? null,
    email: customer.email ?? null,
    taxId: masked ? null : (normalizeTaxID(raw) ?? null),
    taxIdMasked: masked,
  };
}

/** Pix charges on a Woovi (OpenPix) account. Reads `docs/…/woovi/__fixtures__/README.md` for what is still unconfirmed. */
@Injectable()
export class WooviConnector implements Connector {
  /** The Pix Automático subscription always bills the same payer. */
  readonly customerRefs = ['subscriptionId'] as const;
  readonly manifest = {
    id: 'woovi',
    name: 'Woovi',
    version: '1',
    credentialFields: [
      {
        key: 'webhookToken',
        label: 'Token do webhook (cabeçalho Authorization)',
        secret: true,
        generate: true,
        revealOnce: true,
      },
      {
        key: 'appId',
        label: 'AppID da Woovi (opcional, só para ler o pagador)',
        secret: true,
        optional: true,
      },
    ],
    webhookInstructions: {
      pt: 'Na Woovi, crie um webhook com a URL desta conexão e os eventos Cobrança paga (OPENPIX:CHARGE_COMPLETED) e, se você usa Pix Automático (assinaturas), Parcela do Pix Automático paga (PIX_AUTOMATIC_COBR_COMPLETED); para cancelar a nota quando houver reembolso, marque também PIX_TRANSACTION_REFUND_SENT_CONFIRMED. Em Cabeçalhos HTTP, adicione o cabeçalho Authorization e cole o token mostrado aqui no campo Valor. Opcional: a parcela do Pix Automático chega sem o pagador; para a Corvo ler o CPF/CNPJ dele na API da Woovi, crie um AppID na área de aplicações da Woovi (API/Plugins) e cole no campo AppID. Ele só é usado para ler o pagador do Pix; sem ele, a venda espera os dados uma vez e a Corvo lembra o cliente da assinatura.',
      en: 'In Woovi, create a webhook with this connection URL and the paid charge event (OPENPIX:CHARGE_COMPLETED) and, if you use Pix Automático (subscriptions), the paid installment event (PIX_AUTOMATIC_COBR_COMPLETED); to cancel the invoice on a refund, also select PIX_TRANSACTION_REFUND_SENT_CONFIRMED. Under HTTP headers, add an Authorization header and paste the token shown here in the Value field. Optional: a Pix Automático installment arrives without the payer; for Corvo to read their CPF/CNPJ from the Woovi API, create an AppID in the Woovi applications area (API/Plugins) and paste it in the AppID field. It is only used to read the Pix payer; without it, the sale waits for the details once and Corvo remembers the subscription customer.',
    },
    supportedFlows: ['pix-charge'],
  };

  private readonly logger = new Logger(WooviConnector.name);

  constructor(
    private readonly keys: WooviPublicKeyProvider,
    private readonly client: WooviClient = new WooviClient(),
  ) {}

  async authenticate(
    req: InboundRequest,
    connection: ConnectionView,
  ): Promise<DeliveryAuth> {
    const token = connection.credentials.webhookToken;
    const signature = req.headers['x-webhook-signature'];
    if (token) {
      // The client put this token in the webhook headers: it proves the call is for this connection.
      const sent = (req.headers.authorization ?? '').replace(/^Bearer /i, '');
      if (!sameText(sent, token)) return { ok: false, reason: 'bad_token' };
      // Woovi's own signature is then optional, but if it comes it must be right.
      if (!signature) return { ok: true };
    }
    if (!signature) return { ok: false, reason: 'missing_signature' };
    const check = (list: string[]) =>
      list.some((key) => verifies(req.rawBody, signature, key));
    if (check(await this.keys.getKeys(connection.environment)))
      return { ok: true };
    // A failure may just mean Woovi rotated its key; look once more.
    if (check(await this.keys.getKeys(connection.environment, true)))
      return { ok: true };
    return { ok: false, reason: 'bad_signature' };
  }

  parse(req: InboundRequest): ParsedDelivery {
    const body = readBody(req.rawBody);
    // The test Woovi sends when a webhook is registered carries a real event name
    // (any of them) next to `evento: 'teste_webhook'`; it is not a sale.
    if (body.evento === 'teste_webhook') return { kind: 'test' };
    if (typeof body.event !== 'string') return { kind: 'test' };
    if (body.event === REFUND_SENT || body.event === REFUND_LEGACY)
      return this.parseRefund(body.event, body);
    if (body.event === INSTALLMENT_PAID) return this.parseInstallment(body);
    if (!PAID_EVENTS.has(body.event))
      return { kind: 'ignored', externalType: body.event };
    const correlationId = body.charge?.correlationID;
    if (!correlationId)
      throw new ConnectorDataError('Woovi charge has no correlationID');
    return {
      kind: 'operation',
      deliveryId: `${body.event}:${correlationId}:${body.pix?.transactionID ?? body.charge?.transactionID ?? ''}`,
      externalType: body.event,
    };
  }

  private parseInstallment(body: WooviWebhook): ParsedDelivery {
    const id = installmentIdOf(body);
    if (!id)
      throw new ConnectorDataError('Woovi installment has no identifier');
    return {
      kind: 'operation',
      deliveryId: `${INSTALLMENT_PAID}:${id}`,
      externalType: INSTALLMENT_PAID,
    };
  }

  /** The installment carries no payer: a customer shows up only if Woovi sends one, otherwise the sale waits for the document. */
  private toInstallment(body: WooviWebhook): NormalizedOperation {
    const id = installmentIdOf(body);
    if (!id)
      throw new ConnectorDataError('Woovi installment has no identifier');
    const value = body.value ?? body.installment?.value ?? body.cobr?.value;
    if (!Number.isInteger(value))
      throw new ConnectorDataError(
        'Woovi installment value is not an integer number of cents',
      );
    const paidAt = new Date(
      body.cobr?.paymentDate ??
        body.paymentDate ??
        body.createdAt ??
        Date.now(),
    );
    const contract =
      textOf(body.paymentSubscriptionGlobalID) ??
      textOf(body.installment?.paymentSubscriptionGlobalID) ??
      textOf(body.cobr?.recurrencyId);
    const endToEndId = textOf(body.cobr?.endToEndId);
    return {
      operationKey: `installment:${id}`,
      commercialState: 'paid',
      externalRefs: {
        installmentId: id,
        ...(contract ? { subscriptionId: contract } : {}),
        // The refund of this installment names this id as the original payment.
        ...(endToEndId ? { pixEndToEndId: endToEndId } : {}),
      },
      occurredAt: paidAt,
      paidAt,
      currency: 'BRL',
      amountCents: value as number,
      discountCents: 0,
      customer: toCustomer(body.customer),
      items: [],
      description: null,
      sellerIssuesInvoice: true,
    };
  }

  /** Only a total refund counts; a partial one leaves the sale as it is. */
  private parseRefund(event: string, body: WooviWebhook): ParsedDelivery {
    if (event === REFUND_SENT) {
      if (body.refundTransaction?.partial === true)
        return { kind: 'ignored', externalType: event };
      const original = body.originalTransaction?.endToEndId;
      if (!original)
        throw new ConnectorDataError('Woovi refund names no original payment');
      return {
        kind: 'operation',
        deliveryId: `${event}:${body.refundTransaction?.endToEndId ?? original}`,
        externalType: event,
      };
    }
    if (body.pix?.partial === true)
      return { kind: 'ignored', externalType: event };
    const correlationId = body.charge?.correlationID;
    if (!correlationId)
      throw new ConnectorDataError('Woovi refund names no charge');
    return {
      kind: 'operation',
      deliveryId: `${event}:${correlationId}:${body.pix?.transactionID ?? body.pix?.endToEndId ?? ''}`,
      externalType: event,
    };
  }

  normalize(input: {
    connection: ConnectionView;
    payload: unknown;
    delivery: OperationDelivery;
  }): Promise<NormalizedOperation> {
    // Errors must surface as rejections, like any other async connector call.
    return Promise.resolve()
      .then(() => this.toOperation(input.payload))
      .then((operation) => this.withPayer(operation, input.connection));
  }

  /**
   * A Pix Automático installment names no payer. With the client's AppID, Woovi can say who
   * paid that Pix. Any failure (key refused, timeout, no document) leaves the sale as the
   * notice made it, so it waits for the details or uses what Corvo remembers.
   */
  private async withPayer(
    operation: NormalizedOperation,
    connection: ConnectionView,
  ): Promise<NormalizedOperation> {
    const appId = connection.credentials.appId?.trim();
    const endToEndId = operation.externalRefs.pixEndToEndId;
    if (
      !appId ||
      !endToEndId ||
      !operation.externalRefs.installmentId ||
      operation.commercialState !== 'paid' ||
      operation.customer?.taxId
    )
      return operation;
    try {
      const payer = await this.client.getPayerByEndToEndId(
        appId,
        connection.environment,
        endToEndId,
      );
      const taxId = payer?.taxId ? parseCustomerTaxId(payer.taxId) : null;
      if (!payer || !taxId) return operation;
      return {
        ...operation,
        customer: {
          name: operation.customer?.name ?? payer.name,
          email: operation.customer?.email ?? payer.email,
          taxId: taxId.value,
          taxIdMasked: false,
        },
      };
    } catch (error) {
      // Ids and the kind of failure only: never the payer's data.
      this.logger.warn({
        event: 'woovi_payer_lookup_failed',
        connectionId: connection.publicId,
        operationKey: operation.operationKey,
        error: error instanceof Error ? error.name : 'unknown',
      });
      return operation;
    }
  }

  private toRefund(body: WooviWebhook): NormalizedOperation {
    const sent = body.event === REFUND_SENT;
    const refund = sent ? body.refundTransaction : body.pix;
    const key = sent
      ? { ref: 'pixEndToEndId', value: body.originalTransaction?.endToEndId }
      : { ref: 'chargeCorrelationId', value: body.charge?.correlationID };
    if (!key.value)
      throw new ConnectorDataError('Woovi refund names no original payment');
    if (!Number.isInteger(refund?.value))
      throw new ConnectorDataError(
        'Woovi refund value is not an integer number of cents',
      );
    const at = new Date(refund?.time ?? Date.now());
    return {
      // Stands in until the sale is found: the handler swaps in the sale's own key.
      operationKey: `refund:${key.value}`,
      commercialState: 'refunded',
      externalRefs: {},
      refersTo: { ref: key.ref, value: key.value },
      occurredAt: at,
      paidAt: null,
      currency: 'BRL',
      amountCents: refund?.value as number,
      discountCents: 0,
      customer: null,
      items: [],
      description: null,
      sellerIssuesInvoice: true,
    };
  }

  private toOperation(payload: unknown): NormalizedOperation {
    const body = readBody(Buffer.from(String(payload), 'utf8'));
    if (body.event === REFUND_SENT || body.event === REFUND_LEGACY)
      return this.toRefund(body);
    if (body.event === INSTALLMENT_PAID) return this.toInstallment(body);
    const charge = body.charge;
    if (!charge?.correlationID)
      throw new ConnectorDataError('Woovi charge has no correlationID');
    if (!Number.isInteger(charge.value))
      throw new ConnectorDataError(
        'Woovi charge value is not an integer number of cents',
      );
    const paidAt = new Date(body.pix?.time ?? charge.updatedAt ?? Date.now());
    return {
      operationKey: `charge:${charge.correlationID}`,
      commercialState: 'paid',
      externalRefs: {
        chargeCorrelationId: charge.correlationID,
        ...(charge.transactionID
          ? { chargeTransactionId: charge.transactionID }
          : {}),
        ...(body.pix?.transactionID
          ? { pixTransactionId: body.pix.transactionID }
          : {}),
        ...(body.pix?.endToEndId ? { pixEndToEndId: body.pix.endToEndId } : {}),
      },
      occurredAt: paidAt,
      paidAt,
      currency: 'BRL',
      amountCents: charge.value as number,
      discountCents: 0,
      // The charge customer is the buyer; the Pix payer is only a fallback for a missing document.
      customer: toCustomer(buyerOf(body)),
      items: [],
      description:
        typeof charge.comment === 'string' && charge.comment.trim()
          ? charge.comment.trim()
          : null,
      sellerIssuesInvoice: true,
    };
  }

  validateConnection(
    _credentials: Record<string, string>,
    _environment: IntegrationEnvironment,
    connection: { publicId: string },
  ): Promise<{ externalAccountId: string }> {
    // Nothing to check with Woovi: the webhook is signed with its public key. The account id comes from the connection.
    const digest = createHash('sha256')
      .update(connection.publicId)
      .digest('hex');
    return Promise.resolve({
      externalAccountId: `woovi:${digest.slice(0, 24)}`,
    });
  }
}
