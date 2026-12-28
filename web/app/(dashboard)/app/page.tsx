"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { AttentionCard, type AttentionItem } from "@/components/dashboard/home/attention-card";
import { AuthorizedCard } from "@/components/dashboard/home/authorized-card";
import { FirstAccess } from "@/components/dashboard/home/first-access";
import { RecentNotes, canIssueLike } from "@/components/dashboard/home/recent-notes";
import { SalesWaitingBanner } from "@/components/dashboard/integrations/sales-waiting-banner";
import { NewInvoiceMenu } from "@/components/dashboard/new-invoice-menu";
import { OfficeQuestion } from "@/components/office/office-question";
import { Skeleton } from "@/components/ui/skeleton";
import { billing as billingApi, invoices as invoicesApi } from "@/lib/api";
import type { InvoiceOverview, OverviewPeriod } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useBillingEnabled } from "@/lib/deployment-config-context";
import { invoiceHref } from "@/lib/invoice-href";
import { canOpenPath } from "@/lib/route-permissions";
import type { BillingPlan } from "@/lib/types";
import { useInvoiceErrorText } from "@/lib/use-api-error";
import { useGettingStarted } from "@/lib/use-getting-started";
import { usePendingSales } from "@/lib/use-pending-sales";
import { sharersOf, useSharedPlan } from "@/lib/shared-plan";
import { useWorkspaceUsage } from "@/lib/use-workspace-usage";
import { QuotaLines } from "@/components/billing/quota-lines";
import { Card } from "@/components/ui/card";
import { hasQuota, quotasOf } from "@/lib/quotas";

/** The authority's own message may open with its code ("E0014 - ..."); the home screen shows only the sentence. */
const withoutCode = (text: string) => text.replace(/^\s*[A-Z]{0,3}\d{3,4}\s*[-–:]\s*/, "");

export default function OverviewPage() {
  const t = useTranslations("Overview");
  const th = useTranslations("AppHome");
  const tSales = useTranslations("Integrations.pendingSales");
  const invoiceError = useInvoiceErrorText();
  const { session, can, tenantId, fiscalEnvironment } = useAuth();
  const invoiceView = can("nfse.invoices.view");
  const billingEnabled = useBillingEnabled();
  const billingView = billingEnabled && can("billing.view");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const [period, setPeriod] = useState<OverviewPeriod>("7d");
  const scope = `${tenantId}:${fiscalEnvironment}`;
  const overviewKey = `${scope}:${period}`;
  const [overviewState, setOverviewState] = useState<{ key: string; data?: InvoiceOverview; error?: boolean } | null>(null);
  const [billingState, setBillingState] = useState<{ key: string; data?: BillingPlan; error?: boolean } | null>(null);
  const overview = overviewState?.key === overviewKey ? overviewState : null;
  const billing = billingState?.key === scope ? billingState : null;
  const loading = invoiceView && !overview;
  const error = Boolean(overview?.error);
  const start = useGettingStarted();
  const { sales } = usePendingSales();
  const shared = useSharedPlan();
  // Only a principal has other workspaces to watch.
  const usage = useWorkspaceUsage(billingView && sharersOf(tenantId, session?.availableTenants ?? []).length > 0);

  useEffect(() => {
    if (!invoiceView || !tenantId) return;
    const controller = new AbortController();
    invoicesApi.overview(period, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setOverviewState({ key: overviewKey, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setOverviewState({ key: overviewKey, error: true });
      });
    return () => controller.abort();
  }, [period, invoiceView, tenantId, overviewKey]);

  const [billingAttempt, setBillingAttempt] = useState(0);
  useEffect(() => {
    if (!billingView || !tenantId) return;
    let cancelled = false;
    // One automatic retry: a single failed read must not turn into an error on screen.
    const load = (retry: boolean) => billingApi.plan().then((data) => {
      if (!cancelled) setBillingState({ key: scope, data });
    }).catch(() => {
      if (cancelled) return;
      if (retry) timer = setTimeout(() => void load(false), 800);
      else setBillingState((current) => current?.key === scope && current.data ? current : { key: scope, error: true });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    void load(true);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [billingView, tenantId, scope, billingAttempt]);

  // Any sign of a note in the overview settles it without waiting for the first-access reads.
  const data = overview?.data;
  const hasNotes = Boolean(data && (data.recentInvoices.length > 0 || data.dailyActivity.some((day) => day.count > 0) || Object.values(data.counts).some((count) => count > 0)));
  if (!hasNotes && start.status === "loading") {
    return (
      <div className="flex flex-col gap-6">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-[180px]" />
        <span className="sr-only">{tc("loading")}</span>
      </div>
    );
  }
  if (!hasNotes && start.status === "ready") {
    return (
      <FirstAccess state={start}>
        <OfficeQuestion quiet />
        <SalesWaitingBanner />
      </FirstAccess>
    );
  }

  const items: AttentionItem[] = [];
  const rejected = (data?.recentInvoices ?? []).filter((invoice) => invoice.status === "rejected");
  for (const invoice of rejected) {
    const reason = invoice.lastErrorMessage ? withoutCode(invoiceError(invoice.lastErrorCode, invoice.lastErrorMessage)) : "";
    const fix = canIssueLike(invoice, can);
    items.push({
      key: invoice.id,
      title: invoice.customerName ? th("attention.rejected", { name: invoice.customerName }) : th("attention.rejectedAnonymous"),
      text: reason || th("attention.openToSee"),
      action: {
        label: th(fix ? "attention.fix" : "attention.view"),
        name: th(fix ? "attention.fixName" : "attention.viewName", { name: invoice.customerName || th("attention.noCustomer") }),
        href: invoiceHref(invoice),
      },
    });
  }
  // The overview only brings the last five notes: the other rejected ones of the period must not vanish.
  const others = (data?.counts.rejected ?? 0) - rejected.length;
  if (others > 0) {
    items.push({
      key: "more-rejected",
      title: th(rejected.length ? "attention.moreRejected" : "attention.periodRejected", { count: others }),
      text: th("attention.openList"),
      action: { label: th("attention.viewNotes"), href: "/app/invoices" },
    });
  }
  if (sales.length > 0) {
    items.push({
      key: "sales",
      title: tSales("banner", { count: sales.length }),
      text: th("attention.salesText"),
      action: canOpenPath("/app/invoices", can) ? { label: th("attention.viewSales"), href: "/app/invoices?filter=sales" } : null,
    });
  }
  const plan = billingView ? billing?.data : undefined;
  if (plan && !plan.shared && !shared && can("billing.payments.view")) {
    const { avulsoBalance, periodEnd } = plan.usage;
    const quotas = quotasOf(plan.usage);
    // An avulsa pays when a quota runs out, so with avulsas there is nothing to warn about.
    if (!quotas.unlimited && avulsoBalance === 0) {
      const { blocked, cancelAtPeriodEnd } = plan.subscription;
      const end = periodEnd ? new Date(periodEnd) : null;
      const date = end && !Number.isNaN(end.getTime()) ? new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { day: "numeric", month: "long", timeZone: "America/Sao_Paulo" }).format(end) : null;
      const lines = [
        { key: "credits", title: quotas.products?.total ? "attention.creditsServices" : "attention.credits", line: quotas.services },
        { key: "credits-products", title: "attention.creditsProducts", line: quotas.products },
      ] as const;
      for (const { key, title, line } of lines) {
        if (!line || line.total <= 0 || line.used / line.total < 0.8) continue;
        items.push({
          key,
          title: th(title, { left: blocked ? 0 : line.left, total: line.total }),
          text: blocked ? th("attention.planBlocked") : date ? th(cancelAtPeriodEnd ? "attention.planEnds" : "attention.planRenews", { date }) : null,
          action: { label: th("attention.buy"), href: "/app/billing" },
        });
      }
    }
  }
  // The two quotas by type, for whoever has a plan of their own in force.
  const ownPlan = billingView && !shared && billing?.data && !billing.data.shared && !billing.data.subscription.blocked ? billing.data : undefined;
  const periodQuotas = ownPlan?.usage.products ? quotasOf(ownPlan.usage) : null;

  for (const row of usage.data?.role === "payer" ? usage.data.workspaces : []) {
    if (row.isPrincipal || !row.monthlyLimit || row.used / row.monthlyLimit < 0.8) continue;
    const name = row.name || th("attention.unnamedWorkspace");
    items.push({
      key: `limit:${row.id}`,
      title: th("attention.limit", { name, used: row.used, total: row.monthlyLimit }),
      text: null,
      action: { label: th("attention.changeLimit"), name: th("attention.changeLimitName", { name }), href: `/app/settings/usage?limit=${encodeURIComponent(row.id)}` },
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="dash-in flex items-center justify-between gap-4">
        <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] text-text sm:text-[32px]">{t("title")}</h1>
        {/* On phones and tablets the bottom bar already has "Nova nota". */}
        <div className="hidden flex-none lg:block">
          <NewInvoiceMenu triggerClassName="min-h-12 px-5 text-[15px]" />
        </div>
      </header>
      <OfficeQuestion quiet />

      {error && (
        <div role="alert" className="banner banner-danger dash-in">
          <AlertTriangle size={16} aria-hidden className="mt-0.5 flex-none" />
          {t("loadFailed")}
        </div>
      )}
      {billing?.error && billingView && (
        <div role="alert" className="banner banner-danger flex items-center justify-between gap-3">
          <span>{t("creditsLoadFailed")}</span>
          <button type="button" className="btn btn-secondary min-h-11" onClick={() => { setBillingState(null); setBillingAttempt((n) => n + 1); }}>{tc("retry")}</button>
        </div>
      )}

      <AttentionCard key={scope} items={items} />
      {ownPlan && periodQuotas && hasQuota(periodQuotas) && (
        <section aria-label={th("quotaTitle")}>
          <Card className="flex flex-col gap-4 p-5 sm:p-6">
            <h2 className="text-[15px] font-medium text-text">{th("quotaTitle")}</h2>
            <QuotaLines quotas={periodQuotas} avulso={ownPlan.usage.avulsoBalance} />
          </Card>
        </section>
      )}
      {invoiceView && <AuthorizedCard period={period} onPeriod={setPeriod} data={data} loading={loading} failed={error} />}
      {invoiceView && <RecentNotes invoices={data?.recentInvoices ?? []} loading={loading} failed={error} />}
    </div>
  );
}
