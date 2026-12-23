"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Star, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { invoices as invoicesApi, serviceFavorites as favoritesApi } from "@/lib/api";
import { invoiceToFormValues } from "@/lib/invoice-copy";
import { maskCurrency } from "@/lib/masks";
import type { ServiceFavorite } from "@/lib/types";

/** The service fields a shortcut fills. A field left out is not touched. */
export interface ServiceFill { serviceDescription?: string; serviceCode?: string; municipalityCode?: string; amount?: string }

interface Props {
  companyId: string;
  /** Digits of the customer when it is a saved one; the "last invoice" shortcut only exists then. */
  savedCustomerTaxId: string | null;
  /** What the form holds now: the base of "save as favorite". */
  current: { description: string; serviceCode: string; municipalityCode: string; amountCents: number };
  onApply: (fill: ServiceFill) => void;
}

const LABEL_MAX = 80;
/** How many favorites show before "see all". */
const SHOWN = 4;
const defaultLabel = (description: string) => description.trim().replace(/\s+/g, " ").slice(0, 40);

/** Favorites of the company and the last invoice of the customer: two ways to fill the service in one click. */
export function ServiceShortcuts({ companyId, savedCustomerTaxId, current, onApply }: Props) {
  const t = useTranslations("Invoices.shortcuts");
  const [favorites, setFavorites] = useState<ServiceFavorite[]>([]);
  // The answer counts only for the company and customer it was asked for.
  const [lastAnswer, setLastAnswer] = useState<{ key: string; fill: ServiceFill } | null>(null);
  const lastKey = `${companyId}:${savedCustomerTaxId ?? ""}`;
  const last = lastAnswer?.key === lastKey ? lastAnswer.fill : null;
  const [naming, setNaming] = useState(false);
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const ti = useTranslations("InvoiceIssue");

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    Promise.resolve().then(() => favoritesApi.list(companyId)).then((items) => { if (!cancelled) setFavorites(items); }).catch(() => { if (!cancelled) setFavorites([]); });
    return () => { cancelled = true; };
  }, [companyId]);

  useEffect(() => {
    if (!companyId || !savedCustomerTaxId) return;
    let cancelled = false;
    Promise.resolve().then(() => invoicesApi.list({ companyId, customerTaxId: savedCustomerTaxId, status: "authorized", limit: 1 }))
      .then((page) => {
        const invoice = page.items[0];
        if (cancelled || !invoice) return;
        const values = invoiceToFormValues(invoice, "");
        setLastAnswer({ key: lastKey, fill: { serviceDescription: values.serviceDescription, serviceCode: values.serviceCode, municipalityCode: values.municipalityCode, amount: values.amount } });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [companyId, savedCustomerTaxId, lastKey]);

  const canSave = current.description.trim() !== "" && /^\d{6}$/.test(current.serviceCode);

  const save = useCallback(async () => {
    setSaving(true);
    setFailed(false);
    try {
      const created = await favoritesApi.create(companyId, {
        label: label.trim() || defaultLabel(current.description),
        description: current.description.trim(),
        serviceCode: current.serviceCode,
        amountCents: current.amountCents > 0 ? current.amountCents : null,
        municipalityCode: /^\d{7}$/.test(current.municipalityCode) ? current.municipalityCode : null,
      });
      setFavorites((previous) => [...previous, created]);
      setNaming(false);
    } catch { setFailed(true); }
    finally { setSaving(false); }
  }, [companyId, label, current]);

  async function remove(favorite: ServiceFavorite) {
    try {
      await favoritesApi.remove(companyId, favorite.id);
      setFavorites((previous) => previous.filter((item) => item.id !== favorite.id));
    } catch { setFailed(true); }
  }

  const apply = (favorite: ServiceFavorite) => onApply({
    serviceDescription: favorite.description,
    serviceCode: favorite.serviceCode,
    ...(favorite.municipalityCode ? { municipalityCode: favorite.municipalityCode } : {}),
    ...(favorite.amountCents ? { amount: maskCurrency(String(favorite.amountCents)) } : {}),
  });

  if (favorites.length === 0 && !last && !canSave) return null;

  return (
    <div className="flex flex-col gap-3" data-testid="service-shortcuts">
      {last && (
        <div>
          <Button variant="secondary" onClick={() => onApply(last)}>{t("useLast")}</Button>
          <p className="mt-1 text-[13px] text-text-3">{t("useLastHint")}</p>
        </div>
      )}
      {favorites.length > 0 && (
        <div>
          <p className="mb-2 text-[13px] font-medium text-text-2">{ti("recent")}</p>
          <ul className="flex flex-wrap gap-2">
            {(all ? favorites : favorites.slice(0, SHOWN)).map((favorite) => (
              <li key={favorite.id} className="inline-flex max-w-full items-center overflow-hidden rounded-[12px] border border-[#6b6b6b]">
                <button type="button" className="min-h-11 min-w-0 truncate pl-3.5 pr-1 text-[14px] text-text hover:bg-hover" onClick={() => apply(favorite)}>{favorite.label}</button>
                <button type="button" className="flex min-h-11 w-11 flex-none items-center justify-center text-text-3 hover:text-text" aria-label={t("remove", { name: favorite.label })} onClick={() => remove(favorite)}><X size={14} aria-hidden /></button>
              </li>
            ))}
          </ul>
          {favorites.length > SHOWN && <button type="button" aria-expanded={all} className="note-link" onClick={() => setAll((open) => !open)}>{all ? ti("fewer") : ti("all", { count: favorites.length })}</button>}
        </div>
      )}
      {canSave && !naming && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => { setLabel(defaultLabel(current.description)); setNaming(true); }}><Star size={14} aria-hidden /> {t("save")}</Button>
        </div>
      )}
      {naming && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-[12.5px] text-text-4">
            {t("nameLabel")}
            <input className="field" value={label} maxLength={LABEL_MAX} onChange={(event) => setLabel(event.target.value)} />
          </label>
          <Button size="sm" loading={saving} onClick={save}>{t("saveConfirm")}</Button>
          <Button size="sm" variant="ghost" onClick={() => setNaming(false)}>{t("cancel")}</Button>
        </div>
      )}
      {failed && <p role="alert" className="text-[12.5px] text-danger">{t("failed")}</p>}
    </div>
  );
}
