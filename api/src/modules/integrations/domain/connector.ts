import type { ExecutionEnvironment } from '@/shared/domain/execution-environment';

export type IntegrationEnvironment = ExecutionEnvironment;

export interface InboundRequest {
  rawBody: Buffer;
  /** Header names in lowercase. */
  headers: Record<string, string | undefined>;
  query: Record<string, string | undefined>;
}

/** What a connector sees of a connection. Credentials are decrypted, in memory only. */
/** Which invoice a sale issues: service (NFS-e, the default) or product (NF-e). */
export type NoteType = 'nfse' | 'nfe';

/** How the buyer paid, when the platform says it. */
export type PaymentMethod =
  'credit_card' | 'debit_card' | 'pix' | 'boleto' | 'bank_transfer' | 'cash';

export interface ConnectionView {
  publicId: string;
  environment: IntegrationEnvironment;
  externalAccountId: string;
  credentials: Record<string, string>;
}

export type OperationDelivery = {
  kind: 'operation';
  /** Stable across redeliveries of the same event. */
  deliveryId: string;
  externalType: string;
  /** Set when the platform reports it (devMode, livemode). */
  environment?: IntegrationEnvironment;
  /** Set when the event identifies the account. */
  externalAccountId?: string;
};

export type ParsedDelivery =
  | { kind: 'test' }
  | { kind: 'ignored'; externalType: string }
  | OperationDelivery;

export type DeliveryAuth = { ok: true } | { ok: false; reason: string };

export type CommercialState =
  'pending' | 'paid' | 'refunded' | 'disputed' | 'canceled';

export interface NormalizedCustomer {
  name: string | null;
  email: string | null;
  /** Digits only; null when absent. */
  taxId: string | null;
  /** True when the platform masked the document. */
  taxIdMasked: boolean;
  /** Filled in by the client when resolving the sale; platforms do not send it. */
  address?: CustomerAddress;
}

export interface CustomerAddress {
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
  municipalityCode?: string;
}

/**
 * Where the goods of a sale go, as the platform reported it. Kept for a future product invoice:
 * it never enters the service invoice, which only reads `customer.address`. Personal data.
 */
export interface DeliveryAddress {
  /** `shipping`: sent as the delivery address; `customer`: the buyer's address, the only one sent. */
  source: 'shipping' | 'customer';
  /** May carry number and district too, when the platform sends one line for all of it. */
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  /** 8 digits. */
  zip?: string;
  city?: string;
  /** 2-letter UF. */
  state?: string;
  country?: string;
  /** IBGE code; no platform is known to send it yet. */
  municipalityCode?: string;
}

export interface NormalizedOperation {
  /** Identity of the individual charge, e.g. "charge:abc". */
  operationKey: string;
  commercialState: CommercialState;
  externalRefs: Record<string, string>;
  occurredAt: Date;
  paidAt: Date | null;
  currency: string;
  amountCents: number;
  discountCents: number;
  customer: NormalizedCustomer | null;
  items: Array<{
    externalProductId: string | null;
    description: string | null;
    quantity: number;
    /** Price of one unit, when the platform says it. */
    unitPriceCents?: number;
    /** Discount the platform reports on this item; see the connector for whether the price has it off. */
    discountCents?: number;
    /** The seller's product code, only when it is not the `externalProductId`. */
    sku?: string;
    /** Units sold, when `quantity` does not say it; only the product invoice reads it. */
    soldQuantity?: number;
  }>;
  /** Shipping charged on the sale (part of `amountCents`), when the platform says it. */
  freightCents?: number;
  deliveryAddress?: DeliveryAddress;
  /** What the buyer paid, when `amountCents` is something else (a seller's share); only the product invoice reads it. */
  paidCents?: number;
  /** Only the product invoice reads it. */
  paymentMethod?: PaymentMethod;
  /** What the client typed to complete a product invoice. */
  productOverride?: ProductOverride;
  /** What was sold, as the platform describes it; used on the invoice when the rule sets no description. */
  description?: string | null;
  /**
   * Set when the event cannot name its sale directly (a refund that only knows the original
   * payment): the sale is the one whose `externalRefs[ref]` equals `value`.
   */
  refersTo?: { ref: string; value: string };
  /** What the client typed when resolving the sale; wins over the rule and the platform's text. */
  serviceOverride?: { code?: string; description?: string };
  /** The client's choice for this sale: send the invoice by e-mail or not. */
  sendEmailOverride?: boolean;
  /** Set when a person typed `customer`. Stored only: never in the API nor in the invoice request. */
  customerConfirmed?: boolean;
  /** False when the platform says someone else issues the invoice. */
  sellerIssuesInvoice: boolean;
}

/** Address the client typed for the goods of a sale. Personal data. */
export interface ProductAddress {
  street?: string;
  number?: string;
  complement?: string;
  district?: string;
  zip?: string;
  city?: string;
  state?: string;
  cityCode?: string;
}

/** What the client corrected on a sale that issues a product invoice. */
export interface ProductOverride {
  address?: ProductAddress;
  /** Saved product chosen for an item, by its position in `items`. */
  items?: Record<string, string>;
  discountCents?: number;
  freightCents?: number;
  otherCents?: number;
  /** What the buyer paid, as the client confirmed it. */
  paidCents?: number;
  indIeDest?: 1 | 2 | 9;
  stateRegistration?: string;
  /** Issue although the note does not add up to what the buyer paid: the values the client saw. */
  acceptedDifference?: { totalCents: number; paidCents: number };
}

export interface CredentialField {
  key: string;
  label: string;
  secret: boolean;
  /** The platform generates the value on connection creation when the client sends none. */
  generate?: boolean;
  /** Appended to the webhook URL as a query parameter named `key`, shown once when the connection is created. */
  inWebhookUrl?: boolean;
  /** Shown to the client only in the creation response, to paste into the platform (not part of the URL). */
  revealOnce?: boolean;
  /** The client may leave it empty (an optional setting, not a credential). */
  optional?: boolean;
  /**
   * The platform issues this value only after the endpoint exists (a signing secret): the client creates
   * the connection without it, copies our webhook URL, and pastes the value in a second step. Deliveries
   * are rejected until it is set, and the connection cannot be activated without it.
   */
  afterUrl?: boolean;
  /** The allowed values, when the field is a choice; the first is the default. */
  options?: string[];
}

export interface ConnectorManifest {
  id: string;
  name: string;
  version: string;
  credentialFields: CredentialField[];
  webhookInstructions: { pt: string; en: string };
  /** The events the client must tick when registering the webhook, for platforms where that is a manual step. */
  webhookEvents?: string[];
  supportedFlows: string[];
  /** Notes a sale of this platform can issue; left out, only the service invoice. */
  noteTypes?: NoteType[];
}

export interface Connector {
  readonly manifest: ConnectorManifest;
  /**
   * The keys of `externalRefs` that always point to the same customer (a subscription id, a
   * customer id). When a sale of the connection leaves with a valid CPF/CNPJ the integration
   * remembers it for these references, and the next sale of the same reference without a
   * document reuses it. Declare only references that never change owner silently.
   */
  readonly customerRefs?: readonly string[];
  /** True when the account can stay unidentified (an optional key): a validated connection may then have no account id. */
  readonly accountIdOptional?: boolean;
  /** Refuses credentials before they are stored, by throwing ConnectorCredentialRejected. Must never echo a secret. */
  checkCredentials?(credentials: Record<string, string>): void;
  authenticate(
    req: InboundRequest,
    connection: ConnectionView,
  ): Promise<DeliveryAuth>;
  /**
   * Must depend only on `rawBody`: the worker calls it again later, from the
   * stored body, without headers or query.
   */
  parse(req: InboundRequest): ParsedDelivery;
  normalize(input: {
    connection: ConnectionView;
    /** The raw body text, as received. */
    payload: unknown;
    delivery: OperationDelivery;
  }): Promise<NormalizedOperation>;
  validateConnection(
    credentials: Record<string, string>,
    environment: IntegrationEnvironment,
    /** For platforms that identify nothing about the account: the id can come from the connection itself. */
    connection: { publicId: string },
  ): Promise<{ externalAccountId: string | null }>;
}

/** Retry later with backoff. */
export class ConnectorTransientError extends Error {}
/** The credentials are of the wrong kind and must not even be stored (e.g. a full-access secret key). */
export class ConnectorCredentialRejected extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
/** Credentials were rejected: the connection needs to be reauthorized. */
export class ConnectorAuthError extends Error {}
/** The data cannot become an invoice without a person looking at it. */
export class ConnectorDataError extends Error {}
