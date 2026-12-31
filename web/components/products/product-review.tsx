"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Check, TriangleAlert } from "lucide-react";
import { loadProducts, useMoney } from "@/components/products/shared";
import { Field } from "@/components/ui/input";
import { ApiError, productFavorites } from "@/lib/api";
import { parsePrice, reviewLines, sendInBatches, type ImportField, type ImportLine, type ReviewRow } from "@/lib/product-import";
import type { ProductBatchRowError, ProductFavorite } from "@/lib/types";
import { useApiErrorText } from "@/lib/use-api-error";
import { useMediaQuery } from "@/lib/use-media-query";

/** Rows on screen at first, and how many "load more" adds. */
const FIRST = 8;
const MORE = 50;
const FILTERS = ["all", "new", "update", "problem"] as const;
type Filter = (typeof FILTERS)[number];

interface Props { fileName: string; companyId: string; companyName: string; lines: ImportLine[]; products: ProductFavorite[]; onRestart: () => void }

export function ProductReview({ fileName, companyId, companyName, lines: initialLines, products: initialProducts, onRestart }: Props) {
  const t = useTranslations("Products");
  const apiError = useApiErrorText();
  const money = useMoney();
  const desktop = useMediaQuery("(min-width: 768px)");

  const [lines, setLines] = useState(initialLines);
  const [products, setProducts] = useState(initialProducts);
  const [refused, setRefused] = useState<Map<number, ProductBatchRowError[]>>(new Map());
  const [unsent, setUnsent] = useState<Set<number>>(new Set());
  const [savedCount, setSavedCount] = useState(0);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [limit, setLimit] = useState(FIRST);
  const [editing, setEditing] = useState<{ line: number; field: ImportField; value: string } | null>(null);
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { heading.current?.focus(); }, []);
  // Leaving in the middle of a save would lose the parts not sent yet.
  const saving = progress !== null;
  useEffect(() => {
    if (!saving) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  const rows = useMemo(() => reviewLines(lines, products, refused), [lines, products, refused]);
  const count = { all: rows.length, new: 0, update: 0, problem: 0 };
  for (const row of rows) count[row.status]++;
  const ready = rows.filter((row) => row.status !== "problem");
  // After a failed part, the button sends only what did not go.
  const retrying = ready.filter((row) => unsent.has(row.line));
  const toSend = retrying.length ? retrying : ready;
  // Problems first, so what needs the person is on top; then the order of the sheet.
  const rank = (row: ReviewRow) => (row.status !== "problem" ? 0 : row.problem?.kind === "noName" ? 2 : 1);
  const matches = rows.filter((row) => filter === "all" || row.status === filter).sort((a, b) => rank(b) - rank(a));
  const shown = matches.slice(0, limit);

  async function save() {
    if (inFlight.current || toSend.length === 0) return;
    inFlight.current = true; setFailure(null); setEditing(null);
    setProgress({ done: 0, total: toSend.length });
    const outcome = await sendInBatches(toSend, (items) => productFavorites.saveBatch(companyId, items), (done, total) => setProgress({ done, total }));
    const saved = new Set([...outcome.created, ...outcome.updated]);
    if (saved.size) {
      try { setProducts(await loadProducts(companyId)); } catch { /* the old list still compares */ }
    }
    setLines((current) => current.filter((line) => !saved.has(line.line)));
    setSavedCount((n) => n + saved.size);
    setRefused((current) => new Map([...current, ...outcome.refused]));
    setUnsent((current) => new Set([...[...current].filter((line) => !saved.has(line) && !outcome.refused.has(line)), ...outcome.unsent]));
    if (outcome.error) setFailure(apiError(outcome.error, t("review.sendFailed")));
    setProgress(null);
    inFlight.current = false;
  }

  function fix(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const { line, field, value } = editing;
    const clean = field === "description" || field === "code" || field === "unit" || field === "unitPrice" ? value.trim() : value.replace(/[\s.\-/]/g, "");
    setLines((current) => current.map((item) => (item.line === line ? { ...item, values: { ...item.values, [field]: clean } } : item)));
    setRefused((current) => { const next = new Map(current); next.delete(line); return next; });
    setEditing(null);
  }

  const fieldName = (field: ImportField) => t(`review.fields.${field}`);
  const serverField = (errors: ProductBatchRowError[]): ImportField => {
    const field = errors[0]?.field;
    return field && field in (rows[0]?.values ?? {}) ? (field as ImportField) : "description";
  };

  /** The words of a problem: title, what to do and the field the action opens. */
  const problemOf = (row: ReviewRow): { title: string; body: string; action: string; field: ImportField } => {
    const p = row.problem!;
    switch (p.kind) {
      case "noName": return { title: t("review.noName.title"), body: t("review.noName.body"), action: t("review.noName.action"), field: "description" };
      case "repeatedCode": return { title: t("review.repeatedCode.title"), body: t("review.repeatedCode.body", { count: p.lines.length, lines: p.lines.slice(0, 5).join(", ") }), action: t("review.changeCode"), field: "code" };
      case "repeatedName": return { title: t("review.repeatedName.title"), body: t("review.repeatedName.body", { count: p.lines.length, lines: p.lines.slice(0, 5).join(", ") }), action: t("review.changeName"), field: "description" };
      case "nameTaken": return { title: t("review.nameTaken.title"), body: t("review.nameTaken.body"), action: t("review.changeName"), field: "description" };
      case "codeAmbiguous": return { title: t("review.codeAmbiguous.title"), body: t("review.codeAmbiguous.body"), action: t("review.changeCode"), field: "code" };
      case "invalid": return { title: t("review.invalid.title", { field: fieldName(p.field) }), body: t(`review.invalid.${p.field}`), action: t("review.fix"), field: p.field };
      case "server": {
        const code = p.errors[0]?.code;
        return { title: t("review.server.title"), body: code ? apiError(new ApiError(400, "", code), t("review.server.body")) : t("review.server.body"), action: t("review.fix"), field: serverField(p.errors) };
      }
    }
  };

  const changes = (row: ReviewRow) => {
    if (row.changed.length === 0) return t("review.nothingChanges");
    if (row.changed.length === 1 && row.changed[0] === "unitPrice" && row.target?.unitPrice != null) return t("review.priceWas", { price: money(row.target.unitPrice) });
    if (row.changed.length === 1 && t.has(`review.changedOne.${row.changed[0]}`)) return t(`review.changedOne.${row.changed[0]}`);
    return t("review.changed", { count: row.changed.length, fields: row.changed.map(fieldName).join(", ") });
  };

  const situation = (row: ReviewRow) => {
    if (row.status === "problem") {
      const problem = problemOf(row);
      return <div><span className="cat-warn"><TriangleAlert size={16} aria-hidden />{problem.title}</span><div id={`line-${row.line}-problem`} className="cat-muted mt-0.5 !text-[14px]">{problem.body}</div></div>;
    }
    return (
      <div>
        <span className="cat-ok"><Check size={16} strokeWidth={2.2} aria-hidden />{row.status === "new" ? t("review.statusNew") : t("review.statusUpdate")}</span>
        {row.status === "update" && <div className="cat-muted mt-0.5 !text-[14px]">{changes(row)}</div>}
        {row.missing && <div className="mt-0.5 text-[14px] text-[#dcc97c]">{t("review.canSave", { missing: t(`missing.${row.missing}`) })}</div>}
        {unsent.has(row.line) && <div className="mt-0.5 text-[14px] text-[#eda184]">{t("review.notSent")}</div>}
      </div>
    );
  };

  const name = (row: ReviewRow) => row.values.description || t("review.lineNoName", { line: row.line });
  const price = (row: ReviewRow) => {
    const value = row.values.unitPrice ? parsePrice(row.values.unitPrice) : row.target?.unitPrice;
    return value === null || value === undefined ? (row.values.unitPrice || "—") : money(value);
  };
  const action = (row: ReviewRow) => {
    if (row.status !== "problem") return null;
    const problem = problemOf(row);
    return <button type="button" className="cat-link" disabled={saving} aria-label={`${problem.action}: ${t("review.line", { line: row.line })}`} aria-describedby={`line-${row.line}-problem`} aria-expanded={editing?.line === row.line} onClick={() => setEditing({ line: row.line, field: problem.field, value: row.values[problem.field] })}>{problem.action}</button>;
  };
  const editor = (row: ReviewRow) => (
    <form onSubmit={fix} className="flex flex-col gap-2.5 md:flex-row md:items-end" onKeyDown={(event) => { if (event.key === "Escape") setEditing(null); }}>
      <Field label={t("review.editLabel", { field: fieldName(editing!.field), line: row.line })} className="min-w-0 md:w-[360px]">
        {(c) => <input {...c} autoFocus type="text" autoComplete="off" value={editing!.value} onChange={(event) => setEditing({ ...editing!, value: event.target.value })} />}
      </Field>
      <div className="flex gap-2.5">
        <button type="submit" className="cat-btn cat-btn-primary max-md:flex-1">{t("review.confirm")}</button>
        <button type="button" className="cat-btn cat-btn-outline max-md:flex-1" onClick={() => setEditing(null)}>{t("form.cancel")}</button>
      </div>
    </form>
  );

  const filterLabel = { all: "filterAll", new: "filterNew", update: "filterUpdate", problem: "filterProblem" } as const;
  const done = rows.length === 0;
  const back = `/app/products?company=${encodeURIComponent(companyId)}`;

  return (
    <div className="catalog-ui flex flex-col gap-[22px] md:gap-6">
      <div className="flex flex-col items-start gap-1.5">
        <button type="button" className="cat-link" disabled={saving} onClick={onRestart}>{t("review.changeSheet")}</button>
        <h1 ref={heading} tabIndex={-1} className="cat-title outline-none">{t("review.title")}</h1>
        <p className="cat-muted !text-[16px] break-all">{fileName}, {companyName}</p>
      </div>

      {!done && (
        <>
          <div role="group" aria-label={t("review.filterLabel")} className="cat-segment">
            {FILTERS.map((key) => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setLimit(FIRST); }}>{t(`review.${filterLabel[key]}`, { count: count[key] })}</button>
            ))}
          </div>

          <section className="cat-card overflow-hidden">
            {shown.length === 0 ? <p className="cat-muted px-5 py-8 text-center">{t("review.noRows")}</p> : desktop ? (
              <div className="overflow-x-auto">
                <table className="cat-table min-w-[720px]">
                  <caption className="sr-only">{t("review.listLabel")}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className="w-[24%]">{t("columns.description")}</th>
                      <th scope="col" className="w-[15%]">{t("columns.code")}</th>
                      <th scope="col" className="w-[12%] !text-right">{t("columns.unitPrice")}</th>
                      <th scope="col" className="w-[33%]">{t("columns.situation")}</th>
                      <th scope="col" className="w-[16%] !text-right">{t("columns.actions")}</th>
                    </tr>
                  </thead>
                  {shown.map((row) => (
                    <tbody key={row.line}>
                      <tr>
                        <td><strong className="font-semibold text-white break-words">{name(row)}</strong></td>
                        <td className="break-words">{row.values.code || "—"}</td>
                        <td className="text-right">{price(row)}</td>
                        <td>{situation(row)}</td>
                        <td className="text-right">{action(row)}</td>
                      </tr>
                      {editing?.line === row.line && <tr><td colSpan={5}>{editor(row)}</td></tr>}
                    </tbody>
                  ))}
                </table>
              </div>
            ) : (
              <ul className="cat-list" aria-label={t("review.listLabel")}>
                {shown.map((row) => (
                  <li key={row.line}>
                    <div className="flex justify-between gap-3 font-semibold text-white"><span className="min-w-0 break-words">{name(row)}</span><span className="whitespace-nowrap">{price(row)}</span></div>
                    {row.values.code && <div className="cat-muted mt-0.5 !text-[14.5px] break-words">{t("codeLine", { code: row.values.code })}</div>}
                    <div className="flex min-h-11 items-center justify-between gap-3 text-[14.5px]">{situation(row)}<span className="flex-none">{action(row)}</span></div>
                    {editing?.line === row.line && <div className="pt-2">{editor(row)}</div>}
                  </li>
                ))}
              </ul>
            )}
            {matches.length > shown.length && <div className="cat-more"><button type="button" className="cat-link" onClick={() => setLimit(limit === FIRST ? MORE : limit + MORE)}>{t("loadMore")}</button></div>}
          </section>
        </>
      )}

      {failure && <p role="alert" className="banner banner-danger">{failure}</p>}

      <div className="cat-savebar" data-products-savebar={done ? undefined : ""}>
        <div className="min-w-0" role="status">
          <div className="text-[17px] font-semibold md:text-[18px]">
            {progress ? t("review.saving", progress) : done ? t("review.saved", { count: savedCount }) : retrying.length ? t("review.unsent", { count: retrying.length }) : t("review.toSave", { count: ready.length })}
          </div>
          <p className="cat-muted mt-[3px] !text-[14.5px]">
            {!done && savedCount > 0 && `${t("review.saved", { count: savedCount })}. `}
            {!done && !retrying.length && t("review.summary", { created: count.new, updated: count.update })}
            {!done && count.problem > 0 && ` ${t("review.excluded", { count: count.problem })}`}
          </p>
          {progress && <progress className="cat-progress" max={progress.total} value={progress.done} aria-label={t("review.saving", progress)} />}
        </div>
        {done ? (
          <Link href={back} className="cat-btn cat-btn-primary">{t("review.seeProducts")}</Link>
        ) : (
          <button type="button" className="cat-btn cat-btn-primary" disabled={saving || toSend.length === 0} aria-busy={saving || undefined} onClick={() => void save()}>
            {retrying.length ? t("review.retry", { count: retrying.length }) : t("review.save", { count: ready.length })}
          </button>
        )}
      </div>
    </div>
  );
}
