"use client";

import { useLocale, useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import type { InvoiceOverview, OverviewPeriod } from "@/lib/api";
import { cn } from "@/lib/utils";

const BAR_AREA = 96;

// Date-only API values stay in UTC for display so the browser's timezone cannot shift a day.
const calendarDate = (date: string) => new Date(`${date}T12:00:00Z`);

/** Authorized notes of the period: the total, what is still on the way, and one bar per day. */
export function AuthorizedCard({ period, onPeriod, data, loading, failed }: { period: OverviewPeriod; onPeriod: (period: OverviewPeriod) => void; data?: InvoiceOverview; loading: boolean; failed: boolean }) {
  const t = useTranslations("AppHome.authorized");
  const tc = useTranslations("Common");
  const locale = useLocale();
  const tag = locale === "pt" ? "pt-BR" : "en-US";
  const days = data?.dailyActivity ?? [];
  // The same source as the bars, so the number and the chart always agree.
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(1, ...days.map((day) => day.count));
  const short = period === "7d";

  const weekday = new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" });
  const dayMonth = new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", timeZone: "UTC" });
  const axisLabel = (date: string) => {
    if (date === data?.to) return t("today");
    return (short ? weekday : dayMonth).format(calendarDate(date)).replace(/\./g, "");
  };
  const spoken = days.filter((day) => short || day.count > 0).map((day) => t("day", { day: dayMonth.format(calendarDate(day.date)), count: day.count }));
  const description = [t("chart", { days: days.length, total }), ...spoken].join(" ");

  const rest = [
    data && data.counts.processing > 0 ? t("queued", { count: data.counts.processing }) : null,
    data && data.counts.rejected > 0 ? t("rejected", { count: data.counts.rejected }) : null,
  ].filter(Boolean);

  return (
    <section aria-labelledby="authorized-title" className="dash-in dash-in-1 rounded-[12px] border border-border bg-[#101010] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="authorized-title" className="text-[15px] font-medium text-text">{t("title")}</h2>
        <div role="group" aria-label={t("period")} className="flex rounded-[9px] border border-border-strong">
          {(["7d", "30d"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={period === value}
              onClick={() => onPeriod(value)}
              className={cn("min-h-11 min-w-16 cursor-pointer whitespace-nowrap rounded-[8px] px-3.5 text-[13.5px] transition-colors", period === value ? "bg-active text-text" : "text-text-3 hover:text-text")}
            >
              {t(value === "7d" ? "days7" : "days30")}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="mt-4">
          <Skeleton className="h-[120px]" />
          <span className="sr-only">{tc("loading")}</span>
        </div>
      ) : failed || !data ? (
        <p className="mt-6 text-[14px] text-text-3">{t("unavailable")}</p>
      ) : (
        <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-end sm:gap-8">
          <div className="flex-none sm:min-w-40">
            <p data-testid="authorized-total" className="text-[56px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-text sm:text-[72px]">{total}</p>
            {rest.length > 0 && <p className="mt-2 text-[14px] text-text-3">{t("and", { rest: rest.join(t("join")) })}</p>}
          </div>
          <div role="img" aria-label={description} className="min-w-0 flex-1">
            <div aria-hidden className={cn("flex items-end", short ? "gap-2 sm:gap-3" : "gap-[2px] sm:gap-1")}>
              {days.map((day) => (
                <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  {short && <span className="text-[13px] tabular-nums text-text-2">{day.count}</span>}
                  <span
                    data-testid="bar"
                    style={{ height: day.count === 0 ? 3 : Math.max(8, Math.round((day.count / max) * BAR_AREA)) }}
                    className={cn("bar-grow w-full rounded-t-[4px]", short && "max-w-12", day.count === 0 ? "bg-[#333]" : day.date === data.to ? "bg-accent" : "bg-[#2d6a55]")}
                  />
                </div>
              ))}
            </div>
            {short ? (
              <div aria-hidden className="mt-2 flex gap-2 sm:gap-3">
                {days.map((day) => (
                  <span key={day.date} data-testid="axis" className={cn("min-w-0 flex-1 text-center text-[12.5px]", day.date === data.to ? "text-text" : "text-text-3")}>{axisLabel(day.date)}</span>
                ))}
              </div>
            ) : (
              <div aria-hidden className="mt-2 flex justify-between text-[12.5px] text-text-3">
                {[days[0], days[Math.floor((days.length - 1) / 2)], days.at(-1)].map((day) => day && <span key={day.date} data-testid="axis">{axisLabel(day.date)}</span>)}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
