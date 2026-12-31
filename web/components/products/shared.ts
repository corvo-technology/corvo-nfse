"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { collectAll, companies as companiesApi, productFavorites } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { importLocalProducts } from "@/lib/nfe-products";
import type { Company, ProductFavorite } from "@/lib/types";
import { useApiErrorText } from "@/lib/use-api-error";

export const companyName = (company: Company) => company.tradeName || company.legalName;

export function useMoney(): (value: number) => string {
  const locale = useLocale();
  return (value) => new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value);
}

/** The companies of the environment in use; `preferred` (from the address) is chosen when it is one of them. */
export function useCompanyChoice(preferred: string | null) {
  const t = useTranslations("Products");
  const apiError = useApiErrorText();
  const { fiscalEnvironment } = useAuth();
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [chosen, setChosen] = useState(preferred ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    collectAll((cursor) => companiesApi.list({ cursor, limit: 100 }, controller.signal))
      .then((list) => { if (!controller.signal.aborted) { setCompanies(list); setError(null); } })
      .catch((cause: unknown) => { if (!controller.signal.aborted) { setCompanies([]); setError(apiError(cause, t("loadFailed"))); } });
    return () => controller.abort();
    // The companies belong to the environment in use: reload when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fiscalEnvironment]);

  const companyId = companies?.some((c) => c.id === chosen) ? chosen : (companies?.[0]?.id ?? "");
  return { companies, companyId, setCompanyId: setChosen, error };
}

/** The saved products of the company (the old browser list moves to the server first). */
export async function loadProducts(companyId: string, signal?: AbortSignal): Promise<ProductFavorite[]> {
  try { await importLocalProducts(companyId); } catch { /* kept in the browser: tried again next time */ }
  return productFavorites.list(companyId, signal);
}
