"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Plus, TriangleAlert } from "lucide-react";
import { companyName, loadProducts, useCompanyChoice, useMoney } from "@/components/products/shared";
import { DataTableSkeleton } from "@/components/ui/data-table";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { maskNcm } from "@/lib/nfe-form";
import { filterProducts, missingKey } from "@/lib/nfe-products";
import type { ProductFavorite } from "@/lib/types";
import { useApiErrorText } from "@/lib/use-api-error";
import { useMediaQuery } from "@/lib/use-media-query";

const PAGE = 100;

export default function ProductsPage() {
  return <Suspense><Products /></Suspense>;
}

/** The products saved for NF-e and NFC-e items, by company. */
function Products() {
  const t = useTranslations("Products");
  const tc = useTranslations("Common");
  const apiError = useApiErrorText();
  const { can } = useAuth();
  const canEdit = can("nfe.documents.issue");
  const money = useMoney();
  const desktop = useMediaQuery("(min-width: 768px)");
  const { companies, companyId, setCompanyId, error: companiesError } = useCompanyChoice(useSearchParams().get("company"));

  const [state, setState] = useState<{ companyId: string; rows: ProductFavorite[]; error: string | null } | null>(null);
  const [search, setSearch] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    if (!companyId) return;
    const controller = new AbortController();
    loadProducts(companyId, controller.signal)
      .then((rows) => { if (!controller.signal.aborted) setState({ companyId, rows, error: null }); })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setState({ companyId, rows: [], error: apiError(cause, t("loadFailed")) }); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  const loaded = state?.companyId === companyId ? state : null;
  const rows = loaded?.rows ?? [];
  const loading = companies === null || (companyId !== "" && loaded === null);
  const error = companiesError ?? loaded?.error;
  const lacking = rows.filter((p) => missingKey(p) !== null).length;
  // With nothing left to fix, the filter turns itself off.
  const filtering = onlyMissing && lacking > 0;
  const found = filterProducts(rows, search);
  const matches = filtering ? found.filter((p) => missingKey(p) !== null) : found;
  const shown = matches.slice(0, limit);
  const href = (path: string) => `/app/products/${path}?company=${encodeURIComponent(companyId)}`;

  const status = (product: ProductFavorite) => {
    const missing = missingKey(product);
    return missing ? <span className="cat-warn"><TriangleAlert size={16} aria-hidden />{t(`missing.${missing}`)}</span> : <span className="cat-muted">{t("ready")}</span>;
  };
  const edit = (product: ProductFavorite) => canEdit && <Link href={href(encodeURIComponent(product.id))} className="cat-link" aria-label={t("editNamed", { name: product.description })}>{t("edit")}</Link>;

  return (
    <div className="catalog-ui flex flex-col gap-[22px] md:gap-6">
      <div className="flex flex-col gap-[22px] md:flex-row md:items-center md:justify-between md:gap-4">
        <h1 className="cat-title">{t("title")}</h1>
        {canEdit && companyId && (
          <div className="grid grid-cols-2 gap-2.5 md:flex">
            <Link href={href("import")} className="cat-btn cat-btn-outline max-md:px-2">{t("importSheet")}</Link>
            <Link href={href("new")} className="cat-btn cat-btn-primary max-md:px-2"><Plus size={18} aria-hidden />{t("new")}</Link>
          </div>
        )}
      </div>

      {companies && companies.length > 1 && (
        <Field label={t("company")} className="md:max-w-[420px]">
          {(c) => (
            <Select {...c} value={companyId} onChange={(event) => { setLimit(PAGE); setCompanyId(event.target.value); }}>
              {companies.map((company) => <option key={company.id} value={company.id}>{companyName(company)}</option>)}
            </Select>
          )}
        </Field>
      )}

      <Field label={t("search.label")} className="md:max-w-[420px]">
        {(c) => <input {...c} type="search" placeholder={t("search.placeholder")} value={search} onChange={(event) => { setLimit(PAGE); setSearch(event.target.value); }} autoComplete="off" spellCheck={false} />}
      </Field>

      {error && <p role="alert" className="banner banner-danger">{error}</p>}

      {loading ? <DataTableSkeleton label={tc("loading")} /> : error ? null : companies?.length === 0 ? (
        <section className="cat-card p-6 text-center"><p className="cat-muted">{t("noCompany")}</p><Link href="/app/companies" className="cat-link">{t("addCompany")}</Link></section>
      ) : (
        <div className="flex flex-col gap-1.5 md:gap-2">
          {lacking > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="cat-muted">{t("missingCount", { count: lacking })}</p>
              <button type="button" className="cat-link" aria-pressed={filtering} onClick={() => { setLimit(PAGE); setOnlyMissing(!filtering); }}>{filtering ? t("showAll") : t("onlyMissing")}</button>
            </div>
          )}
          {shown.length === 0 ? (
            <section className="cat-card flex flex-col items-center gap-2 px-6 py-12 text-center">
              <p className="font-semibold">{rows.length ? t("empty.noMatch") : t("empty.title")}</p>
              {rows.length === 0 && <p className="cat-muted max-w-[440px]">{t("empty.body")}</p>}
            </section>
          ) : (
            <section className="cat-card overflow-hidden">
              {desktop ? (
                <div className="overflow-x-auto">
                  <table className="cat-table min-w-[640px]">
                    <caption className="sr-only">{t("title")}</caption>
                    <thead>
                      <tr>
                        <th scope="col" className="w-[40%]">{t("columns.description")}</th>
                        <th scope="col" className="w-[15%]">{t("columns.code")}</th>
                        <th scope="col" className="w-[17%]">{t("columns.ncm")}</th>
                        <th scope="col" className="w-[16%] !text-right">{t("columns.unitPrice")}</th>
                        <th scope="col" className="w-[12%] !text-right">{t("columns.actions")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((p) => (
                        <tr key={p.id}>
                          <td><strong className="font-semibold text-white break-words">{p.description}</strong><div className="mt-0.5 text-[14px]">{status(p)}</div></td>
                          <td className="break-words">{p.code || "—"}</td>
                          <td>{p.ncm ? maskNcm(p.ncm) : "—"}</td>
                          <td className="text-right">{p.unitPrice === null ? t("noPrice") : `${money(p.unitPrice)} / ${p.unit}`}</td>
                          <td className="text-right">{edit(p)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <ul className="cat-list" aria-label={t("title")}>
                  {shown.map((p) => (
                    <li key={p.id}>
                      <div className="flex justify-between gap-3 font-semibold text-white"><span className="min-w-0 break-words">{p.description}</span><span className="whitespace-nowrap">{p.unitPrice === null ? t("noPrice") : money(p.unitPrice)}</span></div>
                      {p.code && <div className="cat-muted mt-0.5 !text-[14.5px] break-words">{t("codeLine", { code: p.code })}</div>}
                      <div className="flex min-h-11 items-center justify-between gap-3 text-[14.5px]">{status(p)}{edit(p)}</div>
                    </li>
                  ))}
                </ul>
              )}
              {matches.length > shown.length && <div className="cat-more"><button type="button" className="cat-link" onClick={() => setLimit(limit + PAGE)}>{t("loadMore")}</button></div>}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
