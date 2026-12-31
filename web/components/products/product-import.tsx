"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Upload } from "lucide-react";
import { ProductReview } from "@/components/products/product-review";
import { companyName, loadProducts, useCompanyChoice } from "@/components/products/shared";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { saveBlob } from "@/lib/download";
import { MissingNameColumnError, readLines, templateCsv, type ImportLine } from "@/lib/product-import";
import { SpreadsheetError, readSpreadsheet } from "@/lib/spreadsheet";
import type { ProductFavorite } from "@/lib/types";
import { useApiErrorText } from "@/lib/use-api-error";
import { useFileDrop } from "@/lib/use-file-drop";

interface Sheet { fileName: string; companyId: string; companyName: string; lines: ImportLine[]; products: ProductFavorite[] }

/** Spreadsheet of products: pick the file, then check it. The file is read here, in the browser. */
export function ProductImport() {
  const t = useTranslations("Products");
  const locale = useLocale() === "pt" ? "pt" : "en";
  const apiError = useApiErrorText();
  const { companies, companyId, setCompanyId, error: companiesError } = useCompanyChoice(useSearchParams().get("company"));
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);

  async function pick(file: File | null) {
    if (!file || inFlight.current || sheet) return;
    const company = companies?.find((c) => c.id === companyId);
    if (!company) return setError(t("noCompany"));
    inFlight.current = true; setReading(true); setError(null);
    try {
      const lines = readLines(await readSpreadsheet(file));
      // Without the saved products there is nothing to compare with: stop here instead of guessing.
      const products = await loadProducts(company.id);
      setSheet({ fileName: file.name, companyId: company.id, companyName: companyName(company), lines, products });
    } catch (cause) {
      if (cause instanceof SpreadsheetError) setError(t(`import.errors.${cause.code}`));
      else if (cause instanceof MissingNameColumnError) setError(t("import.errors.noNameColumn"));
      else setError(apiError(cause, t("loadFailed")));
    } finally {
      inFlight.current = false; setReading(false);
      if (input.current) input.current.value = "";
    }
  }

  const dragging = useFileDrop((file) => void pick(file));

  if (sheet) return <ProductReview {...sheet} onRestart={() => setSheet(null)} />;

  return (
    <div className="catalog-ui flex flex-col gap-[22px] md:gap-6">
      <div className="flex flex-col items-start gap-1.5">
        <Link href={`/app/products?company=${encodeURIComponent(companyId)}`} className="cat-link">{t("form.back")}</Link>
        <h1 className="cat-title">{t("import.title")}</h1>
        <p className="cat-muted !text-[16px]">{t("import.subtitle")}</p>
      </div>

      <section className="cat-card cat-pad max-w-[760px]" aria-labelledby="sheet-section">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="sheet-section" className="cat-h2">{t("import.sheet")}</h2>
          <button type="button" className="cat-link" onClick={() => saveBlob(new Blob([templateCsv(locale)], { type: "text/csv;charset=utf-8" }), t("import.templateFile"))}>{t("import.template")}</button>
        </div>
        <div className={`cat-drop mt-3 ${dragging ? "cat-drop-over" : ""}`}>
          <Upload size={28} strokeWidth={1.7} aria-hidden className="cat-muted" />
          <div>
            <strong className="font-semibold max-md:hidden">{t("import.drop")}</strong>
            <strong className="font-semibold md:hidden">{t("import.pick")}</strong>
            <p className="cat-muted mt-[3px] !text-[14.5px]">{t("import.formats")}</p>
          </div>
          <input ref={input} type="file" accept=".csv,.xlsx" className="sr-only" tabIndex={-1} aria-label={t("import.sheet")} onChange={(event) => void pick(event.target.files?.[0] ?? null)} />
          <button type="button" className="cat-btn cat-btn-outline" disabled={reading || !companyId} aria-busy={reading || undefined} aria-describedby={error ? "sheet-error" : undefined} onClick={() => input.current?.click()}>
            {reading ? t("import.reading") : t("import.choose")}
          </button>
        </div>
        {(error ?? companiesError) && <p id="sheet-error" role="alert" className="banner banner-danger mt-4">{error ?? companiesError}</p>}
        <p className="mt-4 text-[15px]">{t("import.updateNote")}</p>
        <Field label={t("company")} className="mt-5">
          {(c) => (
            <Select {...c} value={companyId} disabled={reading} onChange={(event) => setCompanyId(event.target.value)}>
              {(companies ?? []).map((company) => <option key={company.id} value={company.id}>{companyName(company)}</option>)}
            </Select>
          )}
        </Field>
      </section>

      <p className="cat-muted">{t("import.nothingSaved")}</p>
    </div>
  );
}
