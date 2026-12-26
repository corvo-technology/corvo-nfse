"use client";

import { Select } from "@/components/ui/select";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { emptyItem, itemTotal, ITEM_EXTRAS, maskNcm, type ItemExtra, type NfeItemForm } from "@/lib/nfe-form";
import { NFE_CSOSNS } from "@/lib/nfe";
import { maskCurrency } from "@/lib/masks";
import Link from "next/link";
import { toItemFields, useProducts, type SavedProduct } from "@/lib/nfe-products";
import { useApiErrorText } from "@/lib/use-api-error";
import { ProductPicker } from "@/components/nfe/product-picker";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

interface NfeItemsEditorProps {
  /** The company whose saved products are offered. */
  companyId: string;
  items: NfeItemForm[];
  onChange: (items: NfeItemForm[]) => void;
  /** Problems by field path, as the API names them (`items[1].ncm`). */
  errors: Record<string, string>;
  /** CSOSN of the company, shown as what "default" means. */
  defaultCsosn?: string;
  /** Simples credit rate (%) of the company: the placeholder of the credit field of an item with CSOSN 101. */
  defaultPCredSN?: number | null;
  /** CFOP that fits the recipient (5102 / 6102); empty while unknown. */
  suggestedCfop?: string;
  /** NF-e: also insurance and other expenses. The NFC-e only has discount and freight. */
  allExtras?: boolean;
}

const NCM_LOOKUP = "https://portalunico.siscomex.gov.br/classif/#/sumario?perfil=publico";

/** The products of the note: add, remove and edit. The totals shown are only a preview. */
export function NfeItemsEditor({ companyId, items, onChange, errors, defaultCsosn, defaultPCredSN, suggestedCfop, allExtras = false }: NfeItemsEditorProps) {
  const t = useTranslations("Nfe.form.items");
  const locale = useLocale();
  const money = (value: number) => new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL" }).format(value);
  const apiError = useApiErrorText();
  const { products, save } = useProducts(companyId);
  // The item that was just saved as a product (or the one whose saving failed), shown under its button.
  const [note, setNote] = useState<{ index: number; text: string; ok: boolean } | null>(null);
  // Items that already carry discount, freight... (a copied note) start with the fields open.
  const hasExtras = (item: NfeItemForm) => ITEM_EXTRAS.some((field) => (item[field] ?? "").trim() !== "");
  const [openExtras, setOpenExtras] = useState<Set<number>>(() => new Set(items.flatMap((item, index) => (hasExtras(item) ? [index] : []))));
  const toggleExtras = (index: number) => setOpenExtras((current) => { const next = new Set(current); if (!next.delete(index)) next.add(index); return next; });
  const extraFields: ItemExtra[] = allExtras ? [...ITEM_EXTRAS] : ["discount", "freight"];
  const set = (index: number, patch: Partial<NfeItemForm>) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const add = (product?: SavedProduct) => onChange([...items, { ...emptyItem(), ...(suggestedCfop ? { cfop: suggestedCfop } : {}), ...product, cfopManual: false }]);
  // The last item is the one that is still empty: a saved product fills it instead of adding a row.
  const saveAsProduct = async (index: number) => {
    try {
      const saved = await save(items[index]);
      setNote({ index, ok: saved !== null, text: saved ? t("savedAsProduct") : t("saveNeedsFields") });
    } catch (cause) { setNote({ index, ok: false, text: apiError(cause, t("saveFailed")) }); }
  };
  const use = (index: number, product: SavedProduct) => set(index, { ...product, quantity: items[index].quantity || "1", cfopManual: false, cfop: suggestedCfop || product.cfop });
  return (
    <div className="flex flex-col gap-4">
      {items.map((item, index) => {
        const error = (field: string) => errors[`items[${index}].${field}`];
        return (
          <fieldset key={index} className="grid items-start gap-3 rounded-[12px] border border-border p-4 sm:grid-cols-6">
            <legend className="px-1 text-sm text-text-3">{t("item", { number: index + 1 })}</legend>
            {products.length > 0 && item.description === "" && (
              <div className="sm:col-span-6"><ProductPicker products={products} onPick={(product) => use(index, toItemFields(product))} /></div>
            )}
            <Field className="sm:col-span-4" label={t("description")} error={error("description")} required>{(c) => <Input {...c} maxLength={120} placeholder={t("descriptionPlaceholder")} value={item.description} onChange={(e) => set(index, { description: e.target.value })} />}</Field>
            <Field className="sm:col-span-2" label={t("code")} hint={t("codeHint")} error={error("code")} optionalLabel={t("optional")}>{(c) => <Input {...c} maxLength={60} placeholder={t("codePlaceholder", { number: index + 1 })} value={item.code} onChange={(e) => set(index, { code: e.target.value })} />}</Field>
            <Field className="sm:col-span-2" label={t("ncm")} hint={t("ncmHint")} error={error("ncm")} required>
              {(c) => <Input {...c} inputMode="numeric" maxLength={10} placeholder={t("ncmPlaceholder")} value={maskNcm(item.ncm)} onChange={(e) => set(index, { ncm: e.target.value.replace(/\D/g, "").slice(0, 8) })} />}
            </Field>
            <Field className="sm:col-span-2" label={t("cfop")} hint={t("cfopHint")} error={error("cfop")} required>{(c) => <Input {...c} inputMode="numeric" maxLength={4} placeholder="5102" value={item.cfop} onChange={(e) => set(index, { cfop: e.target.value.replace(/\D/g, "").slice(0, 4), cfopManual: true })} />}</Field>
            <Field className="sm:col-span-2" label={t("csosn")} hint={t("csosnHint")} error={error("tax.csosn")}>
              {(c) => (
                <Select {...c} value={item.csosn} onChange={(e) => set(index, { csosn: e.target.value as NfeItemForm["csosn"] })}>
                  <option value="">{defaultCsosn ? t("csosnDefaultWith", { csosn: defaultCsosn }) : t("csosnDefault")}</option>
                  {NFE_CSOSNS.map((csosn) => <option key={csosn} value={csosn}>{csosn}</option>)}
                </Select>
              )}
            </Field>
            {item.csosn === "101" && (
              <Field className="sm:col-span-2" label={t("pCredSN")} hint={t("pCredSNHint")} error={error("tax.pCredSN")} optionalLabel={t("optional")}>
                {(c) => <Input {...c} inputMode="decimal" autoComplete="off" placeholder={defaultPCredSN ? String(defaultPCredSN).replace(".", ",") : "2,50"} value={item.pCredSN ?? ""} onChange={(e) => set(index, { pCredSN: e.target.value.replace(/[^\d.,]/g, "").slice(0, 6) })} />}
              </Field>
            )}
            <p className="-mt-1 text-[12.5px] text-text-3 sm:col-span-6"><a href={NCM_LOOKUP} target="_blank" rel="noreferrer" className="underline">{t("ncmLookup")}</a></p>
            <Field className="sm:col-span-2" label={t("unit")} error={error("unit")}>{(c) => <Input {...c} maxLength={6} placeholder="UN" value={item.unit} onChange={(e) => set(index, { unit: e.target.value.toUpperCase() })} />}</Field>
            <Field className="sm:col-span-2" label={t("quantity")} error={error("quantity")} required>{(c) => <Input {...c} inputMode="decimal" placeholder="1" value={item.quantity} onChange={(e) => set(index, { quantity: e.target.value.replace(/[^\d.,]/g, "") })} />}</Field>
            <Field className="sm:col-span-2" label={t("unitPrice")} error={error("unitPrice")} required>{(c) => <Input {...c} inputMode="decimal" placeholder="0,00" value={item.unitPrice} onChange={(e) => set(index, { unitPrice: maskCurrency(e.target.value) })} />}</Field>
            <div className="sm:col-span-6">
              <button type="button" className="text-[13px] text-text-3 underline" aria-expanded={openExtras.has(index)} onClick={() => toggleExtras(index)}>{t("extras")}</button>
            </div>
            {openExtras.has(index) && extraFields.map((field) => (
              <Field key={field} className="sm:col-span-2" label={t(field)} error={error(field)} optionalLabel={t("optional")}>
                {(c) => <Input {...c} inputMode="decimal" placeholder="0,00" value={item[field] ?? ""} onChange={(e) => set(index, { [field]: maskCurrency(e.target.value) })} />}
              </Field>
            ))}
            <p className="text-right text-sm text-text-2 sm:col-span-6">{t("lineTotal")}: <strong className="font-mono">{money(itemTotal(item))}</strong></p>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-6">
              <Button variant="ghost" onClick={() => void saveAsProduct(index)} disabled={!companyId}>{t("saveAsProduct")}</Button>
              {note?.index === index && <p role={note.ok ? "status" : "alert"} className={`text-[12.5px] ${note.ok ? "text-text-3" : "text-danger"}`}>{note.text}</p>}
            </div>
            {error("") && <p role="alert" className="text-[12.5px] text-danger sm:col-span-6">{error("")}</p>}
            {items.length > 1 && (
              <div className="sm:col-span-6">
                <Button variant="ghost" onClick={() => onChange(items.filter((_, i) => i !== index))} aria-label={t("remove", { number: index + 1 })}><Trash2 size={14} aria-hidden />{t("removeShort")}</Button>
              </div>
            )}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="secondary" onClick={() => add()}><Plus size={14} aria-hidden />{t("add")}</Button>
        <Link href="/app/products" className="text-[13px] text-text-3 underline">{t("manageProducts")}</Link>
      </div>
    </div>
  );
}
