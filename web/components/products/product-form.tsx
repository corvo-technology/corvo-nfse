"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { companyName, loadProducts, useCompanyChoice } from "@/components/products/shared";
import { Button } from "@/components/ui/button";
import { DataTableSkeleton } from "@/components/ui/data-table";
import { Field } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { ApiError, productFavorites } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { NFE_CSOSNS, getNfeSettings } from "@/lib/nfe";
import { maskNcm } from "@/lib/nfe-form";
import { EMPTY_FORM, PRODUCT_ORIGINS, PRODUCT_UNITS, formErrors, toForm, toNewInput, toPatch, type ProductForm } from "@/lib/product-form";
import type { ProductFavorite } from "@/lib/types";
import { useApiErrorText } from "@/lib/use-api-error";
import { NoAccess } from "@/components/dashboard/no-access";

type Errors = Partial<Record<keyof ProductForm, string>>;

/** A new product (no `productId`) or the edit of a saved one. Only the name is required. */
export function ProductFormScreen({ productId }: { productId?: string }) {
  const t = useTranslations("Products");
  const tc = useTranslations("Common");
  const apiError = useApiErrorText();
  const router = useRouter();
  const { can } = useAuth();
  const { companies, companyId, setCompanyId, error: companiesError } = useCompanyChoice(useSearchParams().get("company"));

  const [loaded, setLoaded] = useState<{ companyId: string; products: ProductFavorite[] } | null>(null);
  const [defaults, setDefaults] = useState<{ companyId: string; csosn: string; origin: number } | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const filled = useRef(false);

  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    loadProducts(companyId, controller.signal)
      .then((products) => {
        if (controller.signal.aborted) return;
        setLoaded({ companyId, products });
        const product = products.find((p) => p.id === productId);
        if (product && !filled.current) { filled.current = true; setForm(toForm(product)); }
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setFailure(apiError(cause, t("loadFailed"))); });
    // Only the hint of the selects: without it they just say "company default".
    getNfeSettings(companyId, controller.signal)
      .then((s) => { if (!controller.signal.aborted) setDefaults({ companyId, csosn: s.defaultCsosn, origin: s.defaultOrigin }); })
      .catch(() => undefined);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, productId]);

  const current = loaded?.companyId === companyId ? loaded : null;
  const product = current?.products.find((p) => p.id === productId);
  const company = defaults?.companyId === companyId ? defaults : null;
  const back = `/app/products?company=${encodeURIComponent(companyId)}`;

  const set = (field: keyof ProductForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = field === "ncm" ? maskNcm(event.target.value) : event.target.value;
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => (e[field] ? { ...e, [field]: undefined } : e));
  };

  const show = (next: Errors) => {
    setErrors(next);
    // The first field with a problem gets the focus, after it is marked.
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || !current) return;
    const invalid: Errors = Object.fromEntries(formErrors(form).map((field) => [field, t(`form.errors.${field}`)]));
    // The API updates the product with the same name instead of repeating it: a new one must not overwrite it.
    const name = form.description.trim().toLowerCase();
    if (!productId && current.products.some((p) => p.description.toLowerCase() === name)) invalid.description = t("form.nameTaken");
    setFailure(null);
    if (Object.keys(invalid).length) return show(invalid);
    inFlight.current = true; setBusy(true);
    try {
      if (productId) await productFavorites.update(companyId, productId, toPatch(form));
      else await productFavorites.save(companyId, toNewInput(form) as Parameters<typeof productFavorites.save>[1]);
      router.push(back);
    } catch (cause) {
      const message = apiError(cause, t("form.saveFailed"));
      const code = cause instanceof ApiError ? (cause.code ?? "") : "";
      if (/PRODUCT_CODE_TAKEN$/.test(code)) show({ code: message });
      else if (/PRODUCT_DESCRIPTION_TAKEN$/.test(code)) show({ description: message });
      else setFailure(message);
      inFlight.current = false; setBusy(false);
    }
  }

  async function remove() {
    if (!productId) return;
    setBusy(true);
    try { await productFavorites.remove(companyId, productId); router.push(back); }
    catch (cause) { setFailure(apiError(cause, t("remove.failed"))); setConfirming(false); setBusy(false); }
  }

  if (!can("nfe.documents.issue")) return <NoAccess />;

  const input = (field: keyof ProductForm, label: string, options: { hint?: string; optional?: boolean; inputMode?: "numeric" | "decimal"; maxLength?: number; className?: string; prefix?: string; required?: boolean } = {}) => (
    <Field label={label} hint={options.hint} optionalLabel={options.optional ? t("form.optional") : undefined} error={errors[field]} className={options.className}>
      {(c) => {
        const control = <input {...c} type="text" inputMode={options.inputMode} maxLength={options.maxLength} required={options.required} value={form[field]} onChange={set(field)} autoComplete="off" className={options.prefix ? "field !pl-[46px]" : "field"} />;
        return options.prefix ? <span className="relative block"><span aria-hidden className="cat-muted pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 !text-[16px]">{options.prefix}</span>{control}</span> : control;
      }}
    </Field>
  );

  const header = (
    <div className="flex flex-col items-start gap-1.5">
      <Link href={back} className="cat-link">{t("form.back")}</Link>
      <h1 className="cat-title break-words">{productId ? (product?.description ?? t("form.editTitle")) : t("form.newTitle")}</h1>
      <p className="cat-muted">{productId ? t("form.editSubtitle") : t("form.newSubtitle")}</p>
    </div>
  );

  if (companiesError || (failure && !current)) return <div className="catalog-ui flex flex-col gap-6">{header}<p role="alert" className="banner banner-danger">{companiesError ?? failure}</p></div>;
  if (companies && !companyId) return <div className="catalog-ui flex flex-col gap-6">{header}<p className="cat-muted">{t("noCompany")}</p></div>;
  if (!current) return <div className="catalog-ui flex flex-col gap-6">{header}<DataTableSkeleton label={tc("loading")} /></div>;
  if (productId && !product) return <div className="catalog-ui flex flex-col gap-6">{header}<p role="alert" className="banner banner-warn">{t("form.notFound")}</p></div>;

  const units: string[] = PRODUCT_UNITS.includes(form.unit as (typeof PRODUCT_UNITS)[number]) ? [...PRODUCT_UNITS] : [...PRODUCT_UNITS, form.unit];

  return (
    <div className="catalog-ui flex flex-col gap-[22px] md:gap-6">
      {header}
      <form ref={formRef} onSubmit={save} noValidate className="flex max-w-[760px] flex-col gap-[22px] md:gap-6">
        {!productId && companies && companies.length > 1 && (
          <Field label={t("company")}>
            {(c) => <Select {...c} value={companyId} onChange={(event) => setCompanyId(event.target.value)}>{companies.map((item) => <option key={item.id} value={item.id}>{companyName(item)}</option>)}</Select>}
          </Field>
        )}
        <section className="cat-card cat-pad" aria-labelledby="product-section">
          <h2 id="product-section" className="cat-h2">{t("form.productSection")}</h2>
          <div className="cat-grid mt-[18px] [--col:220px]">
            {input("description", t("form.name"), { maxLength: 120, required: true, className: "col-span-full" })}
            {input("code", t("form.code"), { hint: t("form.codeHint"), maxLength: 60 })}
            {input("unitPrice", t("form.price"), { inputMode: "decimal", prefix: "R$" })}
            <Field label={t("form.unit")}>
              {(c) => <Select {...c} value={form.unit} onChange={set("unit")}>{units.map((unit) => <option key={unit} value={unit}>{t.has(`form.units.${unit}`) ? t(`form.units.${unit}`) : unit}</option>)}</Select>}
            </Field>
          </div>
        </section>

        <section className="cat-card cat-pad" aria-labelledby="fiscal-section">
          <h2 id="fiscal-section" className="cat-h2">{t("form.fiscalSection")}</h2>
          <p className="cat-muted mt-1">{t("form.fiscalHint")}</p>
          <div className="cat-grid mt-[18px] [--col:280px]">
            {input("ncm", t("form.ncm"), { hint: t("form.ncmHint"), inputMode: "numeric" })}
            <Field label={t("form.csosn")}>
              {(c) => (
                <Select {...c} value={form.csosn} onChange={set("csosn")}>
                  <option value="">{company?.csosn ? t("form.defaultWith", { code: company.csosn }) : t("form.default")}</option>
                  {[...NFE_CSOSNS].sort((a, b) => ["102", "101", "400", "500"].indexOf(a) - ["102", "101", "400", "500"].indexOf(b)).map((code) => <option key={code} value={code}>{t(`form.csosns.${code}`)}</option>)}
                </Select>
              )}
            </Field>
            {input("cfop", t("form.cfop"), { hint: t("form.cfopHint"), inputMode: "numeric", maxLength: 4 })}
            {input("cfopInterstate", t("form.cfopInterstate"), { hint: t("form.cfopInterstateHint"), inputMode: "numeric", maxLength: 4 })}
            <Field label={t("form.origin")} className="col-span-full">
              {(c) => (
                <Select {...c} value={form.origin} onChange={set("origin")}>
                  <option value="">{company ? t("form.defaultWith", { code: company.origin }) : t("form.default")}</option>
                  {PRODUCT_ORIGINS.map((code) => <option key={code} value={code}>{t(`form.origins.${code}`)}</option>)}
                </Select>
              )}
            </Field>
            {input("gtin", t("form.gtin"), { optional: true, inputMode: "numeric", maxLength: 14 })}
            {input("cest", t("form.cest"), { optional: true, inputMode: "numeric", maxLength: 9 })}
          </div>
        </section>

        {failure && <p role="alert" className="banner banner-danger">{failure}</p>}

        <div className="flex flex-col gap-[22px] md:flex-row-reverse md:items-center md:justify-between md:gap-4">
          <div className="flex flex-col gap-2.5 md:flex-row">
            <Link href={back} className="cat-btn cat-btn-outline max-md:!hidden">{t("form.cancel")}</Link>
            <button type="submit" className="cat-btn cat-btn-primary" disabled={busy} aria-busy={busy || undefined}>{t("form.save")}</button>
          </div>
          {productId && <div className="cat-divider"><button type="button" className="cat-link cat-link-danger" onClick={() => setConfirming(true)}>{t("form.delete")}</button></div>}
        </div>
      </form>

      <Modal open={confirming} onClose={() => setConfirming(false)} title={t("remove.title")}>
        <div className="flex flex-col gap-4">
          <p className="text-[14px] text-text-2">{t("remove.body", { name: product?.description ?? "" })}</p>
          <div className="flex justify-end gap-3">
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setConfirming(false)}>{tc("cancel")}</Button>
            <Button variant="danger" className="min-h-11" onClick={() => void remove()} loading={busy}>{t("remove.confirm")}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
