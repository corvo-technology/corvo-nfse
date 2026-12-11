import { maskTaxId } from "./masks";
import type { SavedCustomer } from "./types";

/** What identifies a saved customer in `/customers/{key}`: the CPF/CNPJ, or the id for a customer abroad. */
export const customerKey = (customer: SavedCustomer): string => customer.taxId ?? customer.id;

/** The document shown for a saved customer: CPF/CNPJ, or country + NIF (`noNif` when it has none). */
export function customerDocument(customer: SavedCustomer, noNif: string): string {
  if (customer.taxId) return maskTaxId(customer.taxId);
  return `${customer.foreign?.country ?? ""} · ${customer.foreign?.taxId ?? noNif}`;
}
