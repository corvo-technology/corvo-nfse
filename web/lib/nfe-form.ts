import { errorCodeKey, fieldIssues } from "./api-errors";
import { maskCurrency, maskTaxId } from "./masks";
import { NFE_CSOSNS, type NfeCsosn, type NfeCreateInput, type NfeDocument, type NfeIndPres, type NfeItemInput, type NfeModFrete } from "./nfe";

/** How the sale was made (`indPres`), as the select keeps it. */
export const NFE_IND_PRES = ["1", "2", "3", "4", "5", "9"] as const;
export type NfeIndPresForm = (typeof NFE_IND_PRES)[number];

/** Freight mode (`modFrete`), as the select keeps it; "" is automatic and is not sent. */
export const NFE_MOD_FRETE = ["0", "1", "2", "3", "4", "9"] as const;
export type NfeModFreteForm = "" | (typeof NFE_MOD_FRETE)[number];

/** What the person types: everything is text until it is sent. */
export interface NfeItemForm { code: string; description: string; ncm: string; cfop: string; unit: string; quantity: string; unitPrice: string; csosn: "" | NfeCsosn; /** Simples credit rate (%) of this item, as typed; only used with CSOSN 101. Empty: the company rate is used. */ pCredSN?: string; /** Optional amounts of the item (BRL, as typed): discount, freight, insurance and other expenses. Empty: not sent. */ discount?: string; freight?: string; insurance?: string; other?: string; /** True once the person typed the CFOP: it is then no longer suggested from the recipient's state. */ cfopManual?: boolean }
export interface NfePaymentForm { tPag: string; amount: string }
export interface NfeFormState {
  companyId: string;
  natOp: string;
  /** How the sale was made; "1" (in person) by default. */
  indPres?: NfeIndPresForm;
  /** Sale on a marketplace (TikTok Shop, Mercado Livre...): its CNPJ and the seller's id there. */
  marketplace?: boolean;
  intermediaryCnpj?: string;
  intermediaryId?: string;
  modFrete?: NfeModFreteForm;
  recipient: { taxId: string; name: string; indIeDest: "1" | "2" | "9"; stateRegistration: string; email: string; street: string; number: string; complement: string; district: string; zip: string; cityCode: string; city: string; state: string };
  items: NfeItemForm[];
  payments: NfePaymentForm[];
  change: string;
  additionalInfo: string;
  sendEmail: boolean;
}

/** Payment means the SEFAZ knows (tPag); the ones people use most come first. */
export const PAYMENT_MEANS = ["17", "01", "03", "04", "15", "99"] as const;

/** Every sale may name a marketplace except in person outside the store (5): NT 2020.006 rule B25c-20. */
export const takesIntermediary = (indPres: NfeIndPresForm | undefined): boolean => indPres !== "5";

export const emptyItem = (): NfeItemForm => ({ code: "", description: "", ncm: "", cfop: "5102", unit: "UN", quantity: "1", unitPrice: "", csosn: "" });
export const emptyPayment = (): NfePaymentForm => ({ tPag: "17", amount: "" });
export const emptyForm = (companyId = ""): NfeFormState => ({
  companyId, natOp: "", indPres: "1", marketplace: false, intermediaryCnpj: "", intermediaryId: "", modFrete: "",
  recipient: { taxId: "", name: "", indIeDest: "9", stateRegistration: "", email: "", street: "", number: "", complement: "", district: "", zip: "", cityCode: "", city: "", state: "" },
  items: [emptyItem()], payments: [emptyPayment()], change: "", additionalInfo: "", sendEmail: true,
});

const text = (value: string) => value.trim();
const optional = (value: string) => (value.trim() === "" ? undefined : value.trim());
/** Accepts "10,5", "10.5" and the BRL mask "1.234,56". */
export const toNumber = (value: string) => {
  const text = value.trim();
  return Number(text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text);
};

/** A number as the BRL input shows it: 12.5 becomes "12,50". */
export const toMoneyText = (value: number | string): string => {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  // A price with more than 2 decimals (the NF-e allows 10) is kept as it is, not rounded.
  if (Math.abs(number * 100 - Math.round(number * 100)) > 1e-6) return String(number).replace(".", ",");
  return maskCurrency(String(Math.round(number * 100)));
};

/** The CFOP that fits the operation: 5102 inside the state of the issuer, 6102 for another state. Empty until both are known. */
export function suggestedCfop(issuerState: string | undefined, recipientState: string): string {
  const from = (issuerState ?? "").trim().toUpperCase();
  const to = recipientState.trim().toUpperCase();
  if (from.length !== 2 || to.length !== 2) return "";
  return from === to ? "5102" : "6102";
}

/** NCM as people read it: 6109.10.00 (the API gets only the 8 digits). */
export const maskNcm = (value: string): string => value.replace(/\D/g, "").slice(0, 8).replace(/^(\d{4})(\d)/, "$1.$2").replace(/^(\d{4})\.(\d{2})(\d)/, "$1.$2.$3");

/** The quantity of an item times its price, in cents, so a line total never meets a float. */
export const lineTotal = (item: Pick<NfeItemForm, "quantity" | "unitPrice">): number => {
  const value = toNumber(item.quantity) * toNumber(item.unitPrice);
  return Number.isFinite(value) ? Math.round((value + Number.EPSILON) * 100) / 100 : 0;
};

/** State registration (IE) example for a UF, to show as the placeholder. */
const IE_EXAMPLES: Record<string, string> = { SP: "110.042.490.114", RJ: "99.999.99-3", MG: "062.307.904/0081", RS: "096/3277812", PR: "123.45678-50", SC: "251.040.852", BA: "123456-63", GO: "10.987.654-7", PE: "0321418-40", CE: "06.000001-5", DF: "07.300001.001-09" };
export const ieExample = (uf: string): string => IE_EXAMPLES[uf.trim().toUpperCase()] ?? "110042490114";

/** The tax of an item: its CSOSN, and its own credit rate only when the person typed one for CSOSN 101. */
export function itemTax(item: NfeItemForm): NfeItemInput["tax"] | undefined {
  if (!item.csosn) return undefined;
  const rate = toNumber(item.pCredSN ?? "");
  return { csosn: item.csosn, ...(item.csosn === "101" && rate > 0 ? { pCredSN: rate } : {}) };
}

export const ITEM_EXTRAS = ["discount", "freight", "insurance", "other"] as const;
export type ItemExtra = (typeof ITEM_EXTRAS)[number];

/** The amount typed in an optional field of the item, in reais; 0 when empty or not a number. */
const extraAmount = (value: string | undefined): number => {
  const number = toNumber(value ?? "");
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/** Discount, freight, insurance and other expenses of an item: only the ones above 0 are sent. */
export function itemExtras(item: Partial<Pick<NfeItemForm, ItemExtra>>): Partial<Record<ItemExtra, number>> {
  const result: Partial<Record<ItemExtra, number>> = {};
  for (const field of ITEM_EXTRAS) { const value = extraAmount(item[field]); if (value > 0) result[field] = value; }
  return result;
}

export function toCreateInput(form: NfeFormState): NfeCreateInput {
  const r = form.recipient;
  const items: NfeItemInput[] = form.items.map((item, index) => ({
    // `cProd` is mandatory in the XML, but nobody should have to invent it: ITEM-1, ITEM-2...
    code: text(item.code) || `ITEM-${index + 1}`, description: text(item.description), ncm: text(item.ncm).replace(/\D/g, ""), cfop: text(item.cfop), unit: text(item.unit) || "UN",
    quantity: toNumber(item.quantity), unitPrice: toNumber(item.unitPrice),
    ...itemExtras(item),
    ...(itemTax(item) ? { tax: itemTax(item) } : {}),
  }));
  const intermediary = form.marketplace && takesIntermediary(form.indPres) ? { cnpj: text(form.intermediaryCnpj ?? ""), id: text(form.intermediaryId ?? "") } : undefined;
  const indPres = form.indPres ?? "1";
  return {
    companyId: form.companyId,
    ...(optional(form.natOp) ? { natOp: text(form.natOp) } : {}),
    // In person (1) is the API default without a marketplace; with one the API would assume internet (2), so it is sent.
    ...(indPres !== "1" || intermediary ? { indPres: Number(indPres) as NfeIndPres } : {}),
    ...(intermediary ? { intermediary } : {}),
    ...(form.modFrete ? { modFrete: Number(form.modFrete) as NfeModFrete } : {}),
    recipient: {
      taxId: text(r.taxId), name: text(r.name), indIeDest: Number(r.indIeDest) as 1 | 2 | 9,
      ...(r.indIeDest === "1" ? { stateRegistration: text(r.stateRegistration) } : {}),
      ...(optional(r.email) ? { email: text(r.email) } : {}),
      address: { street: text(r.street), number: text(r.number), ...(optional(r.complement) ? { complement: text(r.complement) } : {}), district: text(r.district), zip: text(r.zip), cityCode: text(r.cityCode), city: text(r.city), state: text(r.state).toUpperCase() },
    },
    items,
    payments: form.payments.map((payment) => ({ tPag: payment.tPag, amount: toNumber(payment.amount) })),
    // Change only exists for cash: a leftover value of another means is never sent.
    ...(optional(form.change) && form.payments.some((payment) => payment.tPag === "01") ? { change: toNumber(form.change) } : {}),
    ...(optional(form.additionalInfo) ? { additionalInfo: text(form.additionalInfo) } : {}),
    sendEmail: form.sendEmail,
  };
}

/** The items of a note as form fields, with the discount, freight, insurance and other expenses it carries. */
export function itemsFromDocument(doc: NfeDocument): NfeItemForm[] {
  const money = (value: string | undefined) => (Number(value) > 0 ? toMoneyText(value as string) : "");
  return doc.items.map((item) => ({
    code: item.code, description: item.description, ncm: item.ncm, cfop: item.cfop, unit: item.unit, quantity: String(Number(item.quantity)), unitPrice: toMoneyText(item.unitPrice), cfopManual: true,
    csosn: NFE_CSOSNS.find((csosn) => csosn === item.tax?.csosn) ?? "", pCredSN: item.tax?.pCredSN == null ? "" : String(item.tax.pCredSN).replace(".", ","),
    discount: money(item.discount), freight: money(item.freight), insurance: money(item.insurance), other: money(item.other),
  }));
}

/** A copied note with one payment: that payment is always the total of the note, so a stale value never blocks the emission. Several payments are left as they are. */
export function paymentsFor<P extends NfePaymentForm>(items: NfeItemForm[], payments: P[]): P[] {
  if (payments.length !== 1) return payments;
  const total = totalsPreview(items);
  return Math.round(toNumber(payments[0].amount) * 100) === Math.round(total * 100) ? payments : [{ ...payments[0], amount: total > 0 ? toMoneyText(total) : "" }];
}

/** The same rule as repeating a note in the API: 9 with freight charged was the old fixed value, so it goes back to automatic. */
function copiedModFrete(doc: NfeDocument): NfeModFreteForm {
  if (doc.modFrete === 9 && Number(doc.totals.vFrete) > 0) return "";
  return NFE_MOD_FRETE.find((value) => value === String(doc.modFrete)) ?? "";
}

/** Fills the form with a rejected note, to fix it and send it again. */
export function fromDocument(doc: NfeDocument): NfeFormState {
  const r = doc.recipient;
  const paid = doc.payment.payments;
  const recipient = r
    ? { taxId: r.taxId, name: r.name, indIeDest: String(r.indIeDest) as "1" | "2" | "9", stateRegistration: r.stateRegistration ?? "", email: r.email ?? "", street: r.address.street, number: r.address.number, complement: r.address.complement ?? "", district: r.address.district, zip: r.address.zip, cityCode: r.address.cityCode, city: r.address.city, state: r.address.state }
    : emptyForm().recipient;
  const items = itemsFromDocument(doc);
  return {
    companyId: doc.companyId, natOp: doc.natOp,
    indPres: NFE_IND_PRES.find((value) => value === String(doc.indPres ?? 1)) ?? "1",
    marketplace: Boolean(doc.intermediary?.cnpj), intermediaryCnpj: doc.intermediary?.cnpj ? maskTaxId(doc.intermediary.cnpj) : "", intermediaryId: doc.intermediary?.id ?? "",
    modFrete: copiedModFrete(doc),
    recipient,
    items,
    payments: paymentsFor(items, paid.map((payment) => ({ tPag: payment.tPag, amount: toMoneyText(payment.amount) }))),
    change: Number(doc.payment.change) > 0 ? toMoneyText(doc.payment.change) : "",
    additionalInfo: doc.additionalInfo ?? "", sendEmail: true,
  };
}

/** The total of one item in cents, as the API's vNF: goods + freight + insurance + other expenses - discount. */
type ItemAmounts = Pick<NfeItemForm, "quantity" | "unitPrice"> & Partial<Pick<NfeItemForm, ItemExtra>>;
const itemCents = (item: ItemAmounts): number => {
  const value = toNumber(item.quantity) * toNumber(item.unitPrice);
  const goods = Number.isFinite(value) ? Math.round((value + Number.EPSILON) * 100) : 0;
  const cents = (field: ItemExtra) => Math.round(extraAmount(item[field]) * 100);
  return goods + cents("freight") + cents("insurance") + cents("other") - cents("discount");
};

/** The total of one item in reais, with its freight, insurance, other expenses and discount. */
export const itemTotal = (item: ItemAmounts): number => itemCents(item) / 100;

/** For display only: the API calculates the real totals. Each item is rounded to cents (half up) like the invoice. */
export function totalsPreview(items: ItemAmounts[]): number {
  return items.reduce((sum, item) => sum + itemCents(item), 0) / 100;
}

/** Payments minus change, in whole cents, so the check never meets a float. */
export function paidPreview(payments: NfePaymentForm[], change: string): number {
  const cents = payments.reduce((sum, payment) => { const value = toNumber(payment.amount); return sum + (Number.isFinite(value) ? Math.round(value * 100) : 0); }, 0);
  const back = change.trim() === "" ? 0 : Math.round(toNumber(change) * 100);
  return (cents - (Number.isFinite(back) ? back : 0)) / 100;
}

/**
 * The field problems of a 400/422 as `{ "items[1].ncm": "text" }`. `translate` gets the code (as the
 * translation tables are keyed) and the API's own sentence as fallback.
 */
export function issueErrors(cause: unknown, translate: (code: string, fallback: string) => string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of fieldIssues(cause)) if (!result[issue.field]) result[issue.field] = translate(errorCodeKey(issue.code), issue.message);
  return result;
}
