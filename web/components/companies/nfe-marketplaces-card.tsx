"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { nfeMarketplaces, type NfeMarketplace } from "@/lib/api";
import { maskTaxId } from "@/lib/masks";
import { useApiErrorText } from "@/lib/use-api-error";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";

interface NfeMarketplacesCardProps {
  companyId: string;
  /** Can the member change them (`nfe.documents.issue`)? */
  canManage: boolean;
}

const EMPTY = { name: "", cnpj: "", storeId: "" };

/** The marketplaces the company sells on, picked in the new NF-e to fill the intermediary (CNPJ and store id). */
export function NfeMarketplacesCard({ companyId, canManage }: NfeMarketplacesCardProps) {
  const t = useTranslations("NfeMarketplaces");
  const apiError = useApiErrorText();
  const [items, setItems] = useState<NfeMarketplace[] | null>(null);
  const [values, setValues] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    nfeMarketplaces.list(companyId, abort.signal)
      .then((list) => { if (!abort.signal.aborted) setItems(list); })
      .catch((cause) => { if (!abort.signal.aborted) { setItems([]); setMessage({ tone: "danger", text: apiError(cause, t("loadFailed")) }); } });
    return () => abort.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const saved = await nfeMarketplaces.save(companyId, { name: values.name.trim(), cnpj: values.cnpj, storeId: values.storeId.trim() });
      setItems((current) => [...(current ?? []).filter((item) => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      setValues(EMPTY);
      setMessage({ tone: "ok", text: t("saved") });
    } catch (cause) {
      setMessage({ tone: "danger", text: apiError(cause, t("saveFailed")) });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setMessage(null);
    try {
      await nfeMarketplaces.remove(companyId, id);
      setItems((current) => (current ?? []).filter((item) => item.id !== id));
    } catch (cause) {
      setMessage({ tone: "danger", text: apiError(cause, t("removeFailed")) });
    }
  };

  const ready = values.name.trim() !== "" && values.cnpj.replace(/[^0-9A-Za-z]/g, "").length >= 14 && values.storeId.trim().length >= 2;

  return (
    <Card id="marketplaces" className="flex scroll-mt-24 flex-col gap-4 p-5" aria-labelledby="marketplaces-title">
      <div>
        <h2 id="marketplaces-title" className="text-base font-medium">{t("title")}</h2>
        <p className="mt-0.5 text-[13px] text-text-3">{t("subtitle")}</p>
      </div>
      {items !== null && items.length === 0 && <p className="text-sm text-text-3">{t("empty")}</p>}
      {items !== null && items.length > 0 && (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3 first:border-t-0">
              <div>
                <p className="font-medium">{item.name}</p>
                <p className="text-sm text-text-3">{maskTaxId(item.cnpj)} · {t("store", { storeId: item.storeId })}</p>
              </div>
              {canManage && <Button type="button" variant="secondary" onClick={() => void remove(item.id)}><Trash2 size={14} aria-hidden />{t("remove")}</Button>}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <form noValidate onSubmit={save} className="grid items-start gap-4 border-t border-border pt-4 sm:grid-cols-3">
          <Field label={t("name")} required>{(c) => <Input {...c} maxLength={60} placeholder={t("namePlaceholder")} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />}</Field>
          <Field label={t("cnpj")} required>{(c) => <Input {...c} inputMode="numeric" autoComplete="off" placeholder="00.000.000/0000-00" value={values.cnpj} onChange={(e) => setValues({ ...values, cnpj: maskTaxId(e.target.value) })} />}</Field>
          <Field label={t("storeId")} hint={t("storeIdHint")} required>{(c) => <Input {...c} maxLength={60} autoComplete="off" value={values.storeId} onChange={(e) => setValues({ ...values, storeId: e.target.value })} />}</Field>
          <div className="flex flex-col gap-2 sm:col-span-3">
            {message && <p role={message.tone === "ok" ? "status" : "alert"} className={message.tone === "ok" ? "banner banner-ok" : "banner banner-danger"}>{message.text}</p>}
            <div><Button type="submit" loading={saving} disabled={!ready}>{t("add")}</Button></div>
          </div>
        </form>
      ) : (
        <>
          {message && <p role="alert" className="banner banner-danger">{message.text}</p>}
          <p className="text-sm text-text-3">{t("readOnly")}</p>
        </>
      )}
    </Card>
  );
}
