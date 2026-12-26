import { foreignTradeToForm } from "./foreign-trade";
import { maskCurrency, maskTaxId } from "./masks";
import type { Invoice } from "./types";

type SnapshotAddress = NonNullable<NonNullable<Invoice["customerSnapshot"]>["address"]>;

/** Every address field of the saved customer except city and state, which the form shows. Null when there is none. */
export function nationalAddressOf(address: SnapshotAddress | undefined | null): Record<string, string> | null {
  if (!address) return null;
  const kept = Object.fromEntries(Object.entries(address).filter(([key, value]) => key !== "city" && key !== "state" && typeof value === "string" && value.trim() !== "")) as Record<string, string>;
  return Object.keys(kept).length > 0 ? kept : null;
}

export const copyInvoiceHref = (invoiceId: string) => `/app/invoices/new?from=${encodeURIComponent(invoiceId)}`;

/** Form values of an existing invoice, ready to issue again. The reference is left empty so the copy is a new invoice, and the competence is today. */
export function invoiceToFormValues(invoice: Invoice, today: string) {
  const customer = invoice.customerSnapshot;
  const foreign = customer?.foreign;
  return {
    companyId: invoice.companyId,
    externalId: "",
    customerTaxId: customer?.taxId ? maskTaxId(customer.taxId) : "",
    customerName: customer?.name ?? "",
    customerEmail: customer?.email ?? "",
    // A customer abroad has a derived address (state "EX") that is not a Brazilian one: it is not copied.
    city: foreign ? "" : customer?.address?.city ?? "",
    state: foreign ? "" : customer?.address?.state ?? "",
    // The rest of the Brazilian address (not editable in the form) travels with the copy, so the DPS keeps the tomador address.
    nationalAddress: foreign ? null : nationalAddressOf(customer?.address),
    serviceDescription: invoice.serviceSnapshot.description ?? "",
    serviceCode: invoice.serviceSnapshot.code ?? "",
    // The NBS the note was issued with, when it was sent with it (otherwise it came from the company profile).
    nbsCode: invoice.serviceSnapshot.fiscal?.nbsCode ?? "",
    municipalityCode: invoice.serviceSnapshot.municipalityCode ?? "",
    competenceDate: today,
    amount: maskCurrency(String(Math.round(invoice.amount * 100))),
    deduction: invoice.deduction ? maskCurrency(String(Math.round(invoice.deduction * 100))) : "",
    purchaseOrder: invoice.serviceSnapshot.purchaseOrder ?? "",
    notes: invoice.serviceSnapshot.notes ?? "",
    // A customer abroad is copied as such, and the Brazilian fields stay empty.
    ...(foreign ? { abroad: "yes", foreignTaxId: foreign.taxId ?? "", noTaxIdReason: foreign.noTaxIdReason ?? "", country: foreign.country, postalCode: foreign.postalCode, foreignCity: foreign.city, region: foreign.region, street: foreign.street, number: foreign.number, district: foreign.district, complement: foreign.complement ?? "" } : { abroad: "", foreignTaxId: "", noTaxIdReason: "", country: "", postalCode: "", foreignCity: "", region: "", street: "", number: "", district: "", complement: "" }),
    foreignTrade: foreignTradeToForm(foreign ? invoice.serviceSnapshot.foreignTrade : undefined),
    sendEmail: Boolean(customer?.email),
  };
}
