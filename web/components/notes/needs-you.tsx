"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { invoices, type IntegrationSale, type InvoiceSummary } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { noteHref } from "@/lib/notes";

/** A rejected note asks for attention for this long; after that it stays in the list, without the warning. */
const REJECTED_DAYS = 30;
const PAGE = 50;

interface Found { total: number; more: boolean; first?: InvoiceSummary }
const NOTHING: Found = { total: 0, more: false };

interface Reason {
  /** The value of "Situação" that lists these. */
  filter: "rejected" | "manual_review" | "sales";
  count: number;
  texts: string[];
  /** Where a single one is solved. */
  single: string;
}

/** What waits for the person: rejected notes, notes to decide and sales that did not become invoices. */
export function NeedsYou({ sales, current, revision }: { sales: IntegrationSale[]; current: string; revision: number }) {
  const t = useTranslations("Notes.attention");
  const locale = useLocale();
  const { tenantId, fiscalEnvironment } = useAuth();
  const scope = `${tenantId}:${fiscalEnvironment}:${revision}`;
  const [state, setState] = useState<{ scope: string; rejected: Found; review: Found } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    const since = Date.now() - REJECTED_DAYS * 24 * 60 * 60 * 1000;
    const read = async (status: string, recent: boolean): Promise<Found> => {
      const page = await invoices.summaries({ status, limit: PAGE }, abort.signal);
      const rows = recent ? page.items.filter((note) => new Date(note.createdAt).getTime() >= since) : page.items;
      // Newest first: there can be more only when the whole page counted.
      return { total: rows.length, more: page.hasMore && rows.length === page.items.length, first: rows[0] };
    };
    // A count that cannot be read is left out: the list itself reports its own failures.
    Promise.all([read("rejected", true).catch(() => NOTHING), read("manual_review", false).catch(() => NOTHING)])
      .then(([rejected, review]) => { if (!abort.signal.aborted) setState({ scope, rejected, review }); });
    return () => abort.abort();
  }, [scope]);

  const found = state?.scope === scope ? state : null;
  if (!found) return null;

  const part = (key: string, count: number, more = false) => t(key, { count, total: `${count}${more ? "+" : ""}` });
  const noTaxId = sales.filter((sale) => sale.blockReason === "customer_tax_id_missing").length;
  const reasons: Reason[] = [
    { filter: "rejected" as const, count: found.rejected.total, texts: [part("rejected", found.rejected.total, found.rejected.more)], single: found.rejected.first ? noteHref(found.rejected.first) : "" },
    { filter: "manual_review" as const, count: found.review.total, texts: [part("review", found.review.total, found.review.more)], single: found.review.first ? noteHref(found.review.first) : "" },
    {
      filter: "sales" as const,
      count: sales.length,
      texts: [...(noTaxId ? [part("noTaxId", noTaxId)] : []), ...(sales.length > noTaxId ? [part("otherSales", sales.length - noTaxId)] : [])],
      single: sales[0] ? `/app/integrations/sales/${sales[0].id}` : "",
    },
  ].filter((reason) => reason.count > 0);
  if (reasons.length === 0) return null;

  const total = reasons.reduce((sum, reason) => sum + reason.count, 0);
  const more = found.rejected.more || found.review.more;
  const list = new Intl.ListFormat(locale === "pt" ? "pt-BR" : "en-US", { type: "conjunction" });
  const listed = (reason: Reason) => `/app/invoices?filter=${reason.filter}`;
  const several = reasons.length > 1;
  const next = reasons.find((reason) => reason.filter !== current);
  const others = several ? reasons.filter((reason) => reason !== next && reason.filter !== current) : [];

  return (
    <section role="status" className="flex flex-col gap-3 rounded-[12px] border !border-[#5a3a2e] bg-[#17110e] p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="min-w-0">
        <p className="flex items-start gap-2.5 text-[15px] text-text"><TriangleAlert size={19} aria-hidden className="mt-px flex-none text-[#eda184]" /><span>{t("title", { count: total, total: `${total}${more ? "+" : ""}`, parts: list.format(reasons.flatMap((reason) => reason.texts)) })}</span></p>
        {others.map((reason) => (
          <Link key={reason.filter} href={listed(reason)} className="mr-4 inline-flex min-h-11 items-center text-[14px] text-text-2 underline underline-offset-4 hover:text-text">
            {t("also", { what: list.format(reason.texts) })}
          </Link>
        ))}
      </div>
      {next && <Link href={!several && next.count === 1 ? next.single : listed(next)} className="btn btn-secondary">{t("resolve")}</Link>}
    </section>
  );
}
