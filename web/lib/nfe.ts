import { idPath, query, request, toPage, unwrap, type Page, type PageParams } from "./api";

/**
 * NF-e (goods, model 55) through the unified `/invoices` routes: the `type` of the request or the
 * type of the document decides. Types mirror what the API answers (camelCase).
 */
type Envelope<T> = { data: T };
type ListBody<T> = { data: T[]; pagination?: { limit?: number; hasMore?: boolean; nextCursor?: string | null } };

export const NFE_STATUSES = ["queued", "contingency_pending", "processing", "authorized", "rejected", "denied", "retry_pending", "reconciliation_required", "manual_review", "cancelling", "cancelled", "discarded"] as const;
export type NfeStatus = (typeof NFE_STATUSES)[number];

/** A problem the API found in one field; `field` is a path such as `items[1].ncm`. */
export interface ValidationIssue { field: string; code: string; message: string }

export interface NfeAddress { street: string; number: string; complement?: string | null; district: string; zip: string; cityCode: string; city: string; state: string }
export interface NfeRecipient { taxId: string; name: string; indIeDest: 1 | 2 | 9; stateRegistration?: string | null; email?: string | null; address: NfeAddress }
/** CSOSN the form offers: 101 (with credit), 102, 400 (not taxed) and 500 (ICMS-ST already charged). */
export type NfeCsosn = "101" | "102" | "400" | "500";
export const NFE_CSOSNS: readonly NfeCsosn[] = ["101", "102", "400", "500"];
export interface NfeItemTaxInput { origin?: number; csosn?: string; /** Simples credit rate (%) of this item; left out, the company one is used. */ pCredSN?: number; pisCst?: string; cofinsCst?: string }
export interface NfeItemInput { code: string; gtin?: string | null; description: string; ncm: string; cest?: string | null; cfop: string; unit: string; quantity: number; unitPrice: number; discount?: number; freight?: number; insurance?: number; other?: number; tax?: NfeItemTaxInput }
export interface NfePaymentInput { tPag: string; amount: number }
/** Body of the dry-run, of the issue and of the resubmission (same body). */
/** Buyer presence of the NF-e: 1 in person, 2 internet, 3 phone, 4 delivery, 5 in person outside the store, 9 other non-presential. */
export type NfeIndPres = 1 | 2 | 3 | 4 | 5 | 9;
/** The marketplace of a sale made on a third-party platform (`infIntermed`): its CNPJ and the seller's id there. */
export interface NfeIntermediaryInput { cnpj: string; id: string }
/** `modFrete`: 0 CIF, 1 FOB, 2 third party, 3 and 4 own transport (sender, recipient), 9 no transport. */
export type NfeModFrete = 0 | 1 | 2 | 3 | 4 | 9;
export interface NfeCreateInput { companyId: string; natOp?: string; modFrete?: NfeModFrete; indPres?: NfeIndPres; intermediary?: NfeIntermediaryInput; recipient: NfeRecipient; items: NfeItemInput[]; payments: NfePaymentInput[]; change?: number; additionalInfo?: string; externalId?: string; sendEmail?: boolean }

/** Card data of a payment of the NFC-e; everything is optional (`tpIntegra` 2 = not integrated). */
export interface NfceCardInput { tpIntegra?: 1 | 2; cnpj?: string; tBand?: string; cAut?: string }
export interface NfcePaymentInput extends NfePaymentInput { card?: NfceCardInput }
/** 1 in person, 4 delivery (needs the consumer's CPF/CNPJ, name and address), 5 in person outside the establishment. */
export type NfceIndPres = 1 | 4 | 5;
/** The consumer of a NFC-e: all optional. */
export interface NfceRecipientInput { taxId?: string; name?: string; email?: string; address?: NfeAddress }
/** Body of the NFC-e (`type: "nfce"`): there is no `natOp`, the sale is always to the final consumer. */
export interface NfceCreateInput { companyId: string; recipient?: NfceRecipientInput; indPres?: NfceIndPres; items: NfeItemInput[]; payments: NfcePaymentInput[]; change?: number; additionalInfo?: string; externalId?: string; sendEmail?: boolean }

export interface NfeLastError { type: "communication" | "validation" | "configuration"; code: string; message: string; hint?: string; issues?: ValidationIssue[] }
export interface NfeItem { nItem: number; code: string; description: string; ncm: string; cfop: string; unit: string; quantity: string; unitPrice: string; total: string; discount?: string; freight?: string; insurance?: string; other?: string; tax?: { origin?: number; csosn?: string; pCredSN?: number | string | null } }
export type NfeKind = "nfe" | "nfce";
export interface NfeDocument {
  type: NfeKind; id: string; companyId: string; environment: "test" | "live"; status: NfeStatus; series: number | null; number: number | null; accessKey: string | null;
  issuedAt: string | null; authorizedAt: string | null; protocol: string | null; cStat: string | null; xMotivo: string | null; cancelReason: string | null; cancelRequestedAt: string | null;
  natOp: string; indPres?: number; /** NF-e only. */ modFrete?: number; /** NF-e only: the marketplace of the sale, if any. */ intermediary?: { cnpj: string | null; id: string | null } | null; /** Null on a NFC-e sold without identifying the consumer. */ recipient: NfeRecipient | null; items: NfeItem[]; totals: { vProd: string; vDesc: string; vFrete: string; vSeg: string; vOutro: string; vNF: string };
  payment: { payments: { tPag: string; amount: string }[]; change: string }; additionalInfo: string | null; externalId: string | null;
  /** NFC-e only: the text of the QR Code (v3, no CSC) and the page where the consumer looks the note up. */
  qrCode?: string | null; urlChave?: string | null;
  /** NFC-e issued off-line (`tpEmis` 9): when, why, and the 24 h limit to transmit it. Null when it was issued online. */
  contingencyAt?: string | null; contingencyReason?: string | null; contingencyDeadlineAt?: string | null;
  /** NF-e only: the `tpEmis` of the key. 1 normal, 6 SVC-AN, 7 SVC-RS (issued through the SEFAZ Virtual de Contingência). */
  emissionType?: 1 | 6 | 7;
  documentsReady: boolean; documentsReadyAt: string | null; emailStatus: string | null; emailSentAt: string | null; attempt: number; lastError: NfeLastError | null; nextCheckAt: string | null; createdAt: string; updatedAt: string;
}
export interface NfeAccepted { type: NfeKind; id: string; status: NfeStatus; replayed?: true }
/** One line of the timeline: a state the note went through, or a fiscal event (cancellation, correction letter). */
export interface NfeTimelineEntry { kind: "status" | "event"; at: string; status: string; from: string | null; tpEvento: string | null; sequence: number | null; eventId: string | null; text?: string | null; cStat: string | null; xMotivo: string | null }
export interface NfeFiscalEvent { id: string; documentId: string; type: "cancellation" | "correction"; sequence: number; status: string; text: string; protocol: string | null; cStat: string | null; xMotivo: string | null }
export interface NfeInutilization { id: string; companyId: string; series: number; start: number; end: number; justification: string; status: "pending" | "homologada" | "rejected"; protocol: string | null; cStat: string | null; xMotivo: string | null; createdAt: string; replayed?: true }
export interface NfeNumberGap { companyId: string; series: number; start: number; end: number }
export type NfeMissingField = string;
export interface NfeSettings {
  companyId: string; stateRegistration: string | null; crt: number | null; /** Tax regime of the company (its fiscal profile), as the company API names it: `Simples Nacional`, `MEI`... */ taxRegime?: string | null; defaultSeries: number; /** Series of the NFC-e (1 when never set). */ nfceDefaultSeries?: number; /** @deprecated Ignored: the NFC-e always goes off-line by itself when the SEFAZ cannot be reached. */ nfceAutoOffline?: boolean; defaultNatOp: string; defaultCsosn: string; /** Simples credit rate (%) used by CSOSN 101. */ pCredSN?: number | null; defaultOrigin: number; defaultPisCst: string; defaultCofinsCst: string;
  enabledAt: string | null;
  /** What the company still lacks to issue an NF-e (`state_registration`, `crt`, `address`...). */
  missing: NfeMissingField[];
  /** Only after a save: the SEFAZ cadastro says the IE just saved will be refused (a warning, never a block). */
  registrationWarning?: string | null;
  /** Can the company issue NF-e/NFC-e? Live with `?check=sefaz`; otherwise the last answer kept (`null` when never checked). */
  readiness?: NfeReadiness | null;
}
export type NfeReadinessStatus = "ready" | "ie_suggested" | "ie_choose" | "no_registration" | "not_enabled" | "not_credentialed" | "ie_mismatch" | "unavailable" | "sefaz_rejected" | "no_certificate" | "company_incomplete";
/** Can the company issue NF-e/NFC-e? Checked at the SEFAZ cadastro (`readiness` of `GET /companies/{id}/nfe-settings?check=sefaz`). */
export interface NfeReadiness { companyId: string; ready: boolean; status: NfeReadinessStatus; message: string; stateRegistration: string | null; suggestedStateRegistration: string | null; registrations: { stateRegistration: string; enabled: boolean }[]; /** With `sefaz_rejected`: what the SEFAZ answered. */ sefazCStat?: string | null; sefazReason?: string | null; missing: NfeMissingField[]; checkedAt: string | null }
export interface NfeSettingsInput { /** Left out, the IE the SEFAZ has for the CNPJ is used (when exactly one is enabled). */ stateRegistration?: string; /** Only to override: the CRT follows the tax regime of the company. */ crt?: 1 | 4; defaultSeries?: number; nfceDefaultSeries?: number; /** @deprecated Ignored by the API. */ nfceAutoOffline?: boolean; defaultNatOp?: string; defaultCsosn?: NfeCsosn; /** Simples credit rate (%), the one in the PGDAS; asked when the default CSOSN is 101. `null` clears it; left out, it stays. */ pCredSN?: number | null; defaultOrigin?: number }
export interface NfeListQuery extends PageParams { companyId?: string; status?: NfeStatus; /** NF-e when omitted. */ type?: NfeKind }
export interface NfeDownload { downloadUrl: string; expiresAt: string; fileName: string; mimeType: string }

const body = (data: unknown, method = "POST"): RequestInit => ({ method, body: JSON.stringify(data) });
const withKey = (data: unknown, idempotencyKey: string, method = "POST"): RequestInit => ({ ...body(data, method), headers: { "idempotency-key": idempotencyKey } });

/** Money as the API sends it: a number or a text like "12.50". */
type Money = string | number;
/** A warning of the preview: the API sends `{code, message}`; a plain text is accepted too. */
export type TaxPreviewWarning = { code: string; message: string } | string;
export interface TaxPreviewApproximate { federal: Money; state: Money; municipal: Money; total: Money; percent: Money; source: string; version: string }
export interface TaxPreviewItem { nItem: number; vProd: Money; icmsSn: { csosn: string; pCredSN?: Money | null; vCredICMSSN?: Money | null }; approximateTaxes: TaxPreviewApproximate | null; ibsCbs: Record<string, unknown> | null; vTotTrib?: Money | null; warnings: TaxPreviewWarning[] }
export interface TaxPreview { items: TaxPreviewItem[]; totals: { vProd: Money; vTotTrib?: Money | null; vTotTribPercent?: Money | null; vCredICMSSN?: Money | null; ibsCbs?: Record<string, unknown> | null }; warnings: TaxPreviewWarning[] }
/** The tax preview of a NF-e or NFC-e: nothing is numbered, sent or charged. */
export const calculateNfeTaxes = async (input: { type: NfeKind; companyId: string; items: NfeItemInput[]; recipient?: { indIeDest?: 1 | 2 | 9; state?: string } }, signal?: AbortSignal) => unwrap(await request<Envelope<TaxPreview>>("/invoices/calculate", { ...body(input), signal }));

/** The dry-run: nothing is numbered, sent or charged. A 422 carries `details` with the fields. */
/** `warnings` only informs (the MEI limit, for example): it never blocks the emission. */
export interface NfeValidation { valid: true; accessKeyPreview: string; warnings?: { code: string; message: string }[] }
export const validateNfe = async (input: NfeCreateInput, signal?: AbortSignal) => unwrap(await request<Envelope<NfeValidation>>("/invoices/validate", { ...body({ type: "nfe", ...input }), signal }));
/** The dry-run of a NFC-e: same answer, nothing is numbered, sent or charged. */
export const validateNfce = async (input: NfceCreateInput, signal?: AbortSignal) => unwrap(await request<Envelope<NfeValidation>>("/invoices/validate", { ...body({ type: "nfce", ...input }), signal }));
/** `idempotencyKey` is made once per form, so a double click never issues two notes. */
export const createNfe = async (input: NfeCreateInput, idempotencyKey: string) => unwrap(await request<Envelope<NfeAccepted>>("/invoices", withKey({ type: "nfe", ...input }, idempotencyKey)));
export const listNfe = async (params: NfeListQuery = {}, signal?: AbortSignal): Promise<Page<NfeDocument>> => toPage(await request<ListBody<NfeDocument>>(`/invoices${query({ type: "nfe", ...params })}`, { signal }));

/**
 * NF-e and NFC-e in one list: asks for both types (each with its own cursor, kept inside one) and
 * merges the page by creation date. Order is exact inside a page; across pages it is approximate.
 */
export async function listNfeAndNfce(params: NfeListQuery = {}, signal?: AbortSignal): Promise<Page<NfeDocument>> {
  type Cursors = { nfe?: string; nfce?: string };
  let cursors: Cursors = {};
  try { cursors = params.cursor ? (JSON.parse(params.cursor) as Cursors) : {}; } catch { cursors = {}; }
  const rest = { ...params, cursor: undefined, type: undefined };
  const limit = Math.max(1, Math.ceil((params.limit ?? 50) / 2));
  const kinds: NfeKind[] = (["nfe", "nfce"] as const).filter((kind) => !params.cursor || kind in cursors);
  const pages = await Promise.all(kinds.map((kind) => listNfe({ ...rest, limit, ...(cursors[kind] ? { cursor: cursors[kind] } : {}), type: kind }, signal)));
  const next: Cursors = {};
  pages.forEach((page, index) => { if (page.hasMore && page.nextCursor) next[kinds[index]] = page.nextCursor; });
  const items = pages.flatMap((page) => page.items).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const more = Object.keys(next).length > 0;
  return { items, hasMore: more, nextCursor: more ? JSON.stringify(next) : null };
}
export const getNfe = async (id: string, signal?: AbortSignal) => unwrap(await request<Envelope<NfeDocument>>(`/invoices/${idPath(id)}`, { signal }));
/** Issues a NFC-e (consumer sale). `idempotencyKey` is made once per form, like the NF-e. */
export const createNfce = async (input: NfceCreateInput, idempotencyKey: string) => unwrap(await request<Envelope<NfeAccepted>>("/invoices", withKey({ type: "nfce", ...input }, idempotencyKey)));
/** Asks the SEFAZ about a note that is waiting (`reconciliation_required`, `manual_review`). */
export const syncNfe = async (id: string) => unwrap(await request<Envelope<NfeDocument>>(`/invoices/${idPath(id)}/sync`, body({})));
export const cancelNfe = async (id: string, justification: string) => unwrap(await request<Envelope<NfeDocument>>(`/invoices/${idPath(id)}/cancel`, body({ justification })));
export const correctNfe = async (id: string, correction: string) => unwrap(await request<Envelope<NfeFiscalEvent>>(`/invoices/${idPath(id)}/corrections`, body({ correction })));
export const discardNfe = async (id: string) => unwrap(await request<Envelope<NfeDocument>>(`/invoices/${idPath(id)}/discard`, body({})));
/** Sends a rejected note again with the same number (the same body as a new one). */
export const resubmitNfe = async (id: string, input: NfeCreateInput | NfceCreateInput, idempotencyKey: string) => unwrap(await request<Envelope<NfeAccepted>>(`/invoices/${idPath(id)}`, withKey(input, idempotencyKey, "PUT")));
export const listNfeEvents = async (id: string, signal?: AbortSignal) => unwrap(await request<Envelope<NfeTimelineEntry[]>>(`/invoices/${idPath(id)}/events`, { signal }));
/** The file itself (the API serves the authorized XML and the DANFE); for a link that expires use `nfeDownloadUrl`. */
export const nfeFile = (id: string, kind: "xml" | "pdf", layout?: "80mm" | "a4") => request<Blob>(`/invoices/${idPath(id)}/${kind}${layout ? query({ layout }) : ""}`, {}, true);
export const nfeDownloadUrl = async (id: string, format: "pdf" | "xml") => unwrap(await request<Envelope<NfeDownload>>(`/invoices/${idPath(id)}/download-url`, body({ format })));
export const listInutilizations = async (params: PageParams & { companyId?: string } = {}, signal?: AbortSignal): Promise<Page<NfeInutilization>> => toPage(await request<ListBody<NfeInutilization>>(`/invoices/inutilizations${query({ type: "nfe", ...params })}`, { signal }));
export const createInutilization = async (input: { companyId: string; series: number; start: number; end: number; justification: string }, idempotencyKey: string) => unwrap(await request<Envelope<NfeInutilization>>("/invoices/inutilizations", withKey({ type: "nfe", ...input }, idempotencyKey)));
export const listNumberGaps = async (companyId?: string, signal?: AbortSignal) => unwrap(await request<Envelope<NfeNumberGap[]>>(`/invoices/number-gaps${query({ type: "nfe", companyId })}`, { signal }));
/** With `check`, the SEFAZ cadastro is asked now and `readiness` is the live answer. */
export const getNfeSettings = async (companyId: string, signal?: AbortSignal, check = false) => unwrap(await request<Envelope<NfeSettings>>(`/companies/${idPath(companyId)}/nfe-settings${check ? "?check=sefaz" : ""}`, { signal }));
export const updateNfeSettings = async (companyId: string, input: NfeSettingsInput) => unwrap(await request<Envelope<NfeSettings>>(`/companies/${idPath(companyId)}/nfe-settings`, body(input, "PUT")));

/** Waiting for the SEFAZ or for Corvo: the detail page keeps looking while the note is in one of these. */
export const NFE_PENDING: readonly NfeStatus[] = ["queued", "contingency_pending", "processing", "retry_pending", "reconciliation_required", "cancelling"];
export const isNfePending = (status: NfeStatus) => NFE_PENDING.includes(status);

/** What each action needs. The API checks again; this only keeps the buttons honest. */
export const nfeActions = (doc: Pick<NfeDocument, "status" | "documentsReady"> & { type?: NfeKind }, can: (permission: string) => boolean) => {
  const manage = can("nfe.documents.manage");
  const issue = can("nfe.documents.issue");
  return {
    sync: manage && (doc.status === "reconciliation_required" || doc.status === "manual_review"),
    cancel: manage && doc.status === "authorized",
    // The NFC-e has no correction letter.
    correct: manage && doc.status === "authorized" && doc.type !== "nfce",
    resubmit: issue && doc.status === "rejected",
    // "Copy": a new note with the same content, to review and issue (any note that was typed once).
    copy: issue,
    // Only an authorized note whose files are ready can be e-mailed again.
    resendEmail: issue && doc.status === "authorized" && doc.documentsReady,
    discard: manage && doc.status === "rejected",
    // An off-line NFC-e is already with the consumer: its XML and DANFCE exist before the SEFAZ answers.
    download: doc.documentsReady || doc.status === "contingency_pending",
  };
};

export const JUSTIFICATION_MIN = 15;
export const JUSTIFICATION_MAX = 255;
export const CORRECTION_MAX = 1000;
export const nfeTaxIdDigits = (value: string) => value.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
