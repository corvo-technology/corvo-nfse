import { maskNcm, toMoneyText } from "./nfe-form";
import { parsePrice } from "./product-import";
import type { ProductCsosn, ProductFavorite, ProductFavoriteInput, ProductFavoritePatch } from "./types";

export const PRODUCT_UNITS = ["UN", "KG", "CX", "PC"] as const;
export const PRODUCT_ORIGINS = ["0", "1", "2", "3", "4", "5", "6", "7", "8"] as const;

export interface ProductForm { description: string; code: string; unitPrice: string; unit: string; ncm: string; csosn: string; cfop: string; cfopInterstate: string; origin: string; gtin: string; cest: string }
export const EMPTY_FORM: ProductForm = { description: "", code: "", unitPrice: "", unit: "UN", ncm: "", csosn: "", cfop: "", cfopInterstate: "", origin: "", gtin: "", cest: "" };

export function toForm(p: ProductFavorite): ProductForm {
  return {
    description: p.description, code: p.code ?? "", unitPrice: p.unitPrice === null ? "" : toMoneyText(p.unitPrice), unit: p.unit || "UN",
    ncm: maskNcm(p.ncm ?? ""), csosn: p.csosn ?? "", cfop: p.cfop ?? "", cfopInterstate: p.cfopInterstate ?? "",
    origin: p.origin === null ? "" : String(p.origin), gtin: p.gtin ?? "", cest: p.cest ?? "",
  };
}

const digits = (value: string) => value.replace(/[\s.]/g, "");

/** The fields that do not pass, by name; each one is also the message key under `Products.form.errors`. */
export function formErrors(form: ProductForm): (keyof ProductForm)[] {
  const filled = (value: string, pattern: RegExp) => digits(value) === "" || pattern.test(digits(value));
  const checks: [keyof ProductForm, boolean][] = [
    ["description", form.description.trim() !== ""],
    ["unitPrice", form.unitPrice.trim() === "" || parsePrice(form.unitPrice) !== null],
    ["ncm", filled(form.ncm, /^\d{8}$/)],
    ["cfop", filled(form.cfop, /^\d{4}$/)],
    ["cfopInterstate", filled(form.cfopInterstate, /^6\d{3}$/)],
    ["gtin", filled(form.gtin, /^(\d{8}|\d{12,14})$/)],
    ["cest", filled(form.cest, /^\d{7}$/)],
  ];
  return checks.filter(([, ok]) => !ok).map(([field]) => field);
}

/** For PATCH: every field goes, and an empty one is cleared with null. */
export function toPatch(form: ProductForm): ProductFavoritePatch {
  const or = (value: string) => value || null;
  return {
    description: form.description.trim(), code: or(form.code.trim()), unit: form.unit,
    unitPrice: form.unitPrice.trim() === "" ? null : parsePrice(form.unitPrice),
    ncm: or(digits(form.ncm)), cfop: or(digits(form.cfop)), cfopInterstate: or(digits(form.cfopInterstate)),
    csosn: or(form.csosn) as ProductCsosn | null, origin: form.origin === "" ? null : Number(form.origin),
    gtin: or(digits(form.gtin)), cest: or(digits(form.cest)),
  };
}

/** For a new product: only what was filled in. */
export function toNewInput(form: ProductForm): ProductFavoriteInput {
  return Object.fromEntries(Object.entries(toPatch(form)).filter(([, value]) => value !== null)) as unknown as ProductFavoriteInput;
}
