import { useCallback, useEffect, useState } from "react";
import { productFavorites } from "./api";
import { toMoneyText, toNumber, type NfeItemForm } from "./nfe-form";
import type { ProductFavorite, ProductFavoriteInput } from "./types";

/** The fields of a note item that a saved product fills. */
export type SavedProduct = Pick<NfeItemForm, "code" | "description" | "ncm" | "cfop" | "unit" | "unitPrice" | "csosn">;

/** The old list, kept in this browser before the catalog moved to the server. */
export const LOCAL_PRODUCTS_KEY = "corvo.nfe.products";

export function toItemFields(product: ProductFavorite): SavedProduct {
  return { code: product.code, description: product.description, ncm: product.ncm ?? "", cfop: product.cfop ?? "", unit: product.unit, unitPrice: product.unitPrice === null ? "" : toMoneyText(product.unitPrice), csosn: product.csosn ?? "" };
}

/** What the API needs to save an item as a product, or null while the item lacks a name or a valid NCM. */
export function toProductInput(item: SavedProduct): ProductFavoriteInput | null {
  const description = item.description.trim();
  const ncm = item.ncm.replace(/\D/g, "");
  if (!description || ncm.length !== 8) return null;
  const code = item.code.trim().slice(0, 60); const unit = item.unit.trim().toUpperCase().slice(0, 6);
  // An empty field is left out, so what the saved product has is kept.
  return {
    description: description.slice(0, 120), ncm,
    ...(code ? { code } : {}),
    ...(unit ? { unit } : {}),
    // The item has one CFOP: 5xxx is the one of the company state, 6xxx the one for another state.
    ...(/^5\d{3}$/.test(item.cfop) ? { cfop: item.cfop } : {}),
    ...(/^6\d{3}$/.test(item.cfop) ? { cfopInterstate: item.cfop } : {}),
    ...(item.unitPrice.trim() ? { unitPrice: Math.max(0, toNumber(item.unitPrice)) } : {}),
    ...(item.csosn ? { csosn: item.csosn } : {}),
  };
}

/** The fiscal data a note needs and the product lacks. CSOSN and origin fall back to the company ones. */
export function missingFiscal(product: Pick<ProductFavorite, "ncm" | "cfop" | "cfopInterstate">): { ncm: boolean; cfop: boolean; cfopInterstate: boolean; any: boolean } {
  const ncm = !product.ncm; // Inside the state the note only takes 5xxx: anything else saved there is as good as none.
  const cfop = !product.cfop?.startsWith("5"); const cfopInterstate = !product.cfopInterstate;
  return { ncm, cfop, cfopInterstate, any: ncm || cfop || cfopInterstate };
}

/** The message key (under `Products.missing`) for what a product lacks, or null when nothing does. */
export function missingKey(product: Pick<ProductFavorite, "ncm" | "cfop" | "cfopInterstate">): "ncm" | "cfop" | "cfopInterstate" | "ncmCfop" | "ncmCfopInterstate" | null {
  const missing = missingFiscal(product);
  if (missing.ncm) return missing.cfop ? "ncmCfop" : missing.cfopInterstate ? "ncmCfopInterstate" : "ncm";
  return missing.cfop ? "cfop" : missing.cfopInterstate ? "cfopInterstate" : null;
}

/** Search by name or code, ignoring case and accents. */
export function filterProducts(products: ProductFavorite[], term: string): ProductFavorite[] {
  const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const needle = fold(term.trim());
  return needle ? products.filter((p) => fold(p.description).includes(needle) || fold(p.code).includes(needle)) : products;
}

function readLocalProducts(): SavedProduct[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOCAL_PRODUCTS_KEY) ?? "[]");
    return Array.isArray(value) ? (value as SavedProduct[]).filter((p) => typeof p?.description === "string") : [];
  } catch { return []; }
}

/**
 * Moves the list kept in this browser to the catalog of the company, once. The key is removed only
 * after every product was sent (or could not be valid), so a failure tries again on the next visit.
 * Returns true when something was imported.
 */
export async function importLocalProducts(companyId: string): Promise<boolean> {
  const local = readLocalProducts();
  try {
    if (localStorage.getItem(LOCAL_PRODUCTS_KEY) === null) return false;
  } catch { return false; }
  const inputs = local.map((p) => toProductInput({ code: p.code ?? "", description: p.description, ncm: p.ncm ?? "", cfop: p.cfop ?? "", unit: p.unit ?? "", unitPrice: p.unitPrice ?? "", csosn: p.csosn ?? "" })).filter((i): i is ProductFavoriteInput => i !== null);
  // The oldest first, so the newest ends as the last one saved.
  for (const input of inputs.reverse()) await productFavorites.save(companyId, input);
  try { localStorage.removeItem(LOCAL_PRODUCTS_KEY); } catch { /* blocked storage: nothing to clean */ }
  return inputs.length > 0;
}

/**
 * The saved products of a company. The first load also moves the old browser list to the server.
 * A failed load leaves an empty list: the item fields can always be typed.
 */
export function useProducts(companyId: string) {
  const [state, setState] = useState<{ companyId: string; products: ProductFavorite[] } | null>(null);

  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    void (async () => {
      try { await importLocalProducts(companyId); } catch { /* kept in the browser: tried again next time */ }
      try {
        const products = await productFavorites.list(companyId, controller.signal);
        if (!controller.signal.aborted) setState({ companyId, products });
      } catch { /* the form works without the catalog */ }
    })();
    return () => controller.abort();
  }, [companyId]);

  const save = useCallback(async (item: SavedProduct): Promise<ProductFavorite | null> => {
    const input = toProductInput(item);
    if (!input || !companyId) return null;
    const saved = await productFavorites.save(companyId, input);
    setState((current) => {
      const others = (current?.companyId === companyId ? current.products : []).filter((p) => p.id !== saved.id);
      return { companyId, products: [...others, saved].sort((a, b) => a.description.localeCompare(b.description)) };
    });
    return saved;
  }, [companyId]);

  return { products: state?.companyId === companyId ? state.products : [], save };
}
