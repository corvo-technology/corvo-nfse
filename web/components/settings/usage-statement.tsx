"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, ScrollText } from "lucide-react";
import { billing } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { invoiceHref } from "@/lib/invoice-href";
import type { UsageEntry, UsageEntryFilter } from "@/lib/usage-entries";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTableSkeleton } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";

const TIME_ZONE = "America/Sao_Paulo";
const MONTHS_BACK = 24;
const PAGE_SIZE = 25;

/** `YYYY-MM-DD` in São Paulo. */
const dayKey = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

function monthOptions(locale: string): Array<{ value: string; label: string }> {
  const [year, month] = dayKey(new Date()).split("-").map(Number);
  const name = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  return Array.from({ length: MONTHS_BACK }, (_, back) => {
    const date = new Date(Date.UTC(year, month - 1 - back, 1));
    const label = name.format(date);
    return { value: date.toISOString().slice(0, 7), label: label.charAt(0).toUpperCase() + label.slice(1) };
  });
}

/** The words and numbers of one line. */
function useEntryText() {
  const t = useTranslations("Statement");
  const locale = useLocale() === "pt" ? "pt-BR" : "en-US";
  const { fiscalEnvironment } = useAuth();
  const count = new Intl.NumberFormat(locale);

  const when = (iso: string) => {
    const date = new Date(iso);
    const time = new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" }).format(date);
    if (dayKey(date) === dayKey(new Date())) return t("today", { time });
    if (dayKey(date) === dayKey(new Date(Date.now() - 86_400_000))) return t("yesterday", { time });
    return t("onDay", { time, date: new Intl.DateTimeFormat(locale, { timeZone: TIME_ZONE, day: "2-digit", month: "2-digit" }).format(date) });
  };

  const documentName = (document: UsageEntry["document"]) => {
    if (!document) return t("types.unknown");
    const type = t(`types.${document.type}`);
    return document.number ? `${type} ${count.format(Number(document.number))}` : type;
  };

  const describe = (entry: UsageEntry): { title: string; detail: string | null; href: string | null } => {
    const { document } = entry;
    const name = documentName(document);
    // A live note only opens with the panel in production.
    const href = document?.id && fiscalEnvironment === "live" ? invoiceHref({ id: document.id, type: document.type }) : null;
    const plain = (title: string, detail: string | null = null) => ({ title, detail, href: null });
    switch (entry.kind) {
      case "note":
        // No id means the person may not open it, so a missing customer says nothing.
        return { title: name, detail: document?.customer_name ?? (document?.type === "nfce" && document.id ? t("counterSale") : null), href };
      case "returned": {
        const values = { name, type: document?.type ?? "unknown" };
        const status = document?.status ?? "";
        const title = ["rejected", "denied"].includes(status) ? t("rejected", values) : ["failed", "discarded", "cancelled"].includes(status) ? t("notIssued", values) : name;
        return { title, detail: document?.customer_name ? t("cameBackWith", { customer: document.customer_name }) : t("cameBack"), href };
      }
      case "other_workspace":
        return plain(t("otherWorkspace"));
      case "other_workspace_returned":
        return plain(t("otherWorkspace"), t("cameBack"));
      case "pack":
        return plain(t("pack"), document ? t("openedBy", { name, type: document.type }) : null);
      case "purchase": {
        const { method, amount_cents: cents } = entry.payment ?? { method: null, amount_cents: null };
        const paid = [method && t(method), cents !== null && new Intl.NumberFormat(locale, { style: "currency", currency: "BRL" }).format(cents / 100)].filter(Boolean);
        return plain(t("purchase"), paid.join(", ") || null);
      }
      case "courtesy":
        return plain(entry.quantity > 0 ? t("courtesy") : t("adjustment"));
      case "adjustment":
        return plain(t("adjustment"));
      default:
        return plain(t("other"));
    }
  };

  const quantity = (entry: UsageEntry) => {
    const amount = Math.abs(entry.quantity);
    const out = entry.quantity < 0;
    return {
      shown: t(`quantity.${entry.unit}`, { sign: out ? "−" : "+", count: amount }),
      spoken: t(`spoken.${entry.unit}${out ? "Out" : "In"}`, { count: amount }),
    };
  };

  return { when, describe, quantity };
}

function Title({ title, href }: { title: string; href: string | null }) {
  return href ? <Link href={href} className="text-text underline decoration-border-strong underline-offset-4 hover:decoration-accent">{title}</Link> : <>{title}</>;
}

function Quantity({ entry, value }: { entry: UsageEntry; value: { shown: string; spoken: string } }) {
  return (
    <span className={cn("whitespace-nowrap tabular-nums", entry.quantity > 0 ? "text-ok" : "text-text")}>
      <span aria-hidden>{value.shown}</span>
      <span className="sr-only">{value.spoken}</span>
    </span>
  );
}

function Entries({ entries }: { entries: UsageEntry[] }) {
  const t = useTranslations("Statement");
  const text = useEntryText();
  const rows = entries.map((entry) => ({ entry, ...text.describe(entry), when: text.when(entry.created_at), quantity: text.quantity(entry), balance: t(`balances.${entry.balance}`) }));
  return (
    <>
      <table className="hidden w-full text-left text-[14px] sm:table">
        <caption className="sr-only">{t("title")}</caption>
        <thead className="text-[12.5px] text-text-3">
          <tr>
            <th scope="col" className="pb-2 pr-3 font-normal">{t("columns.when")}</th>
            <th scope="col" className="pb-2 pr-3 font-normal">{t("columns.what")}</th>
            <th scope="col" className="pb-2 pr-3 font-normal">{t("columns.balance")}</th>
            <th scope="col" className="pb-2 text-right font-normal">{t("columns.quantity")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.entry.id} className="border-t border-border align-top">
              <td className="whitespace-nowrap py-3 pr-3 tabular-nums text-text-2">{row.when}</td>
              <th scope="row" className="break-words py-3 pr-3 font-medium text-text">
                <Title title={row.title} href={row.href} />
                {row.detail && <span className="block text-[12.5px] font-normal text-text-3">{row.detail}</span>}
              </th>
              <td className="py-3 pr-3 text-text-2">{row.balance}</td>
              <td className="py-3 text-right"><Quantity entry={row.entry} value={row.quantity} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul aria-label={t("title")} className="flex flex-col sm:hidden">
        {rows.map((row) => (
          <li key={row.entry.id} className="flex flex-col gap-1 border-t border-border py-3">
            <div className="flex items-start justify-between gap-3 text-[14px]">
              <p className="min-w-0 break-words font-medium text-text"><Title title={row.title} href={row.href} /></p>
              <Quantity entry={row.entry} value={row.quantity} />
            </div>
            {row.detail && <p className="break-words text-[13px] text-text-2">{row.detail}</p>}
            <p className="flex flex-wrap justify-between gap-x-3 text-[12.5px] text-text-3">
              <span className="tabular-nums">{row.when}</span>
              <span>{row.balance}</span>
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The lines of one month. `shared`: a workspace on another one's plan, which buys nothing.
 * `divided`: this plan pays other workspaces, whose quota notes have no line here.
 */
export function UsageStatement({ shared, divided }: { shared: boolean; divided: boolean }) {
  const t = useTranslations("Statement");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const months = useMemo(() => monthOptions(locale === "pt" ? "pt-BR" : "en-US"), [locale]);
  const [month, setMonth] = useState(() => months[0].value);
  const [filter, setFilter] = useState<UsageEntryFilter | "all">("all");
  const [attempt, setAttempt] = useState(0);
  const key = `${month}|${filter}|${attempt}`;
  const [loaded, setLoaded] = useState<{ key: string; entries: UsageEntry[]; cursor: string | null; failed: boolean } | null>(null);
  const [more, setMore] = useState<"loading" | "failed" | null>(null);
  const request = useRef<AbortController | null>(null);
  const loading = loaded?.key !== key;
  const params = useMemo(() => ({ month, ...(filter !== "all" ? { kind: filter } : {}), limit: PAGE_SIZE }), [month, filter]);

  // One request at a time: a new month or filter cancels the one in flight, so it cannot land late.
  useEffect(() => {
    const abort = new AbortController();
    request.current = abort;
    billing.usageEntries(params, abort.signal)
      .then((page) => { if (!abort.signal.aborted) setLoaded({ key, entries: page.items, cursor: page.hasMore ? page.nextCursor : null, failed: false }); })
      .catch(() => { if (!abort.signal.aborted) setLoaded({ key, entries: [], cursor: null, failed: true }); });
    return () => { abort.abort(); request.current?.abort(); };
  }, [params, key]);

  const loadMore = () => {
    if (!loaded?.cursor || more === "loading") return;
    const abort = new AbortController();
    request.current = abort;
    setMore("loading");
    billing.usageEntries({ ...params, cursor: loaded.cursor }, abort.signal)
      .then((page) => {
        if (abort.signal.aborted) return;
        setLoaded((current) => current && { ...current, entries: [...current.entries, ...page.items], cursor: page.hasMore ? page.nextCursor : null });
        setMore(null);
      })
      .catch(() => { if (!abort.signal.aborted) setMore("failed"); });
  };

  const change = (apply: () => void) => { setMore(null); apply(); };
  const filters: Array<UsageEntryFilter | "all"> = ["all", "used", "returned", ...(shared ? [] : ["purchased" as const])];

  return (
    <Card className="flex flex-col gap-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-medium text-text">{t("title")}</h2>
        <Select aria-label={t("month")} value={month} onChange={(event) => { const value = event.target.value; change(() => setMonth(value)); }} className="min-h-11 w-auto">
          {months.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </Select>
      </div>
      {divided && <p className="text-[13px] text-text-3">{t("othersAbove")}</p>}
      <div role="group" aria-label={t("filtersLabel")} className="flex flex-wrap gap-1.5">
        {filters.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => change(() => setFilter(value))}
            className={cn("min-h-11 min-w-11 rounded-[10px] border px-2.5 text-[13px] transition-colors sm:px-3.5", filter === value ? "border-accent-border! bg-accent-surface font-medium text-text" : "border-border text-text-3 hover:text-text-2")}
          >
            {t(`filters.${value}`)}
          </button>
        ))}
      </div>

      {loading ? (
        <DataTableSkeleton label={t("loading")} />
      ) : loaded.failed ? (
        <EmptyState icon={AlertTriangle} tone="danger" title={t("failed")} action={<Button variant="secondary" size="lg" onClick={() => change(() => setAttempt((n) => n + 1))}>{tc("retry")}</Button>} />
      ) : loaded.entries.length === 0 ? (
        <EmptyState icon={ScrollText} title={filter === "all" ? t("empty") : t("emptyFiltered")} />
      ) : (
        <>
          <Entries entries={loaded.entries} />
          {more === "failed" && <p role="alert" className="banner banner-danger">{t("failed")}</p>}
          {loaded.cursor && (
            <Button variant="secondary" size="lg" className="self-center" onClick={loadMore} loading={more === "loading"}>
              {more === "failed" ? tc("retry") : t("loadMore")}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}
