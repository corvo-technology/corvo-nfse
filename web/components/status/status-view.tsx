import type { createTranslator } from "next-intl";
import type { SeoLocale } from "@/lib/seo";
import {
  DESKTOP_DAYS,
  MOBILE_DAYS,
  SERVICE_IDS,
  levelOf,
  summarize,
  type Government,
  type GovernmentState,
  type Level,
  type Measurements,
  type ServiceId,
} from "@/lib/status";
import { STATUS_HISTORY } from "@/lib/status-history";
import { cn } from "@/lib/utils";

/** The messages of the `SiteStatusPage` namespace. */
export type StatusTranslator = (key: string, values?: Parameters<ReturnType<typeof createTranslator>>[1]) => string;

type Tone = "ok" | "warn" | "down" | "none";

const TEXT: Record<Tone, string> = { ok: "text-[#7ff0c9]", warn: "text-[#dcc97c]", down: "text-[#eda184]", none: "text-text-2" };
const DOT: Record<Tone, string> = { ok: "bg-accent", warn: "bg-[#dcc97c]", down: "bg-[#eda184]", none: "bg-[#4a4a4a]" };
const BAR: Record<Level, string> = { ok: "h-[34px] bg-accent", short: "h-[27px] bg-[#dcc97c]", long: "h-[18px] bg-[#eda184]", none: "h-[10px] bg-[#2b2b2b]" };
const LEGEND: [Level, string][] = [["ok", "h-[18px] bg-accent"], ["short", "h-[14px] bg-[#dcc97c]"], ["long", "h-[10px] bg-[#eda184]"], ["none", "h-[6px] bg-[#4a4a4a]"]];

const H2 = "text-[24px] font-semibold leading-[1.25] tracking-[-0.02em]";

/** A late emission is a delay; the API or the dashboard not answering is an outage. */
const downTone = (id: ServiceId): Tone => (id === "emission" ? "warn" : "down");

function formatters(locale: SeoLocale) {
  const tag = locale === "pt" ? "pt-BR" : "en-US";
  const date = (value: string, year = false) =>
    new Intl.DateTimeFormat(tag, { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
  const percent = (value: number) => new Intl.NumberFormat(tag, { minimumFractionDigits: value === 100 ? 0 : 2, maximumFractionDigits: 2 }).format(value);
  const list = (items: string[]) => new Intl.ListFormat(tag, { type: "conjunction" }).format(items);
  return { date, percent, list };
}

function headline(t: StatusTranslator, locale: SeoLocale, data: Measurements | null): { tone: Tone; title: string; lead: string } {
  if (!data) return { tone: "none", title: t("top.unavailable.title"), lead: t("top.unavailable.lead") };
  const measured = SERVICE_IDS.filter((id) => data.services[id]);
  const down = measured.filter((id) => !data.services[id]?.up);
  // The first name of the sentence keeps its capital; the others are written as in running text.
  const names = (ids: ServiceId[]) => formatters(locale).list(ids.map((id, i) => t(`services.${id}.${i === 0 ? "name" : "inline"}`)));
  if (down.length === 0) return { tone: "ok", title: t("top.ok.title"), lead: t("top.ok.lead", { services: names(measured) }) };
  if (down.length === 1) return { tone: downTone(down[0]), title: t(`top.${down[0]}.title`), lead: t(`top.${down[0]}.lead`) };
  return { tone: "down", title: t("top.several.title"), lead: t("top.several.lead", { services: names(down) }) };
}

function State({ tone, label }: { tone: Tone; label: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 whitespace-nowrap text-[15px] font-semibold", TEXT[tone])}>
      <span aria-hidden="true" className={cn("size-[9px] flex-none rounded-full", DOT[tone])} />
      {label}
    </span>
  );
}

/** One period of one service: the bars, what they cover and the percentage. */
function History({ t, locale, id, data, size, className }: { t: StatusTranslator; locale: SeoLocale; id: ServiceId; data: Measurements; size: number; className: string }) {
  const monitor = data.services[id];
  const { days, measured, since, percentage } = summarize(monitor, size);
  const { date, percent } = formatters(locale);
  const value = !monitor || measured === 0 ? t("noMeasurementYet") : percentage === null ? t("measuring") : t("uptime", { percent: percent(percentage) });
  const period = since === null ? null : measured < size ? t("since", { date: date(since) }) : t("lastDays", { days: size });
  const failures = days.filter((day) => levelOf(day) === "short" || levelOf(day) === "long");
  return (
    <div className={className}>
      <div role="img" aria-label={`${t(`services.${id}.name`)}: ${value}`} className={cn("mt-3.5 flex h-[34px] items-end", size === DESKTOP_DAYS ? "gap-[3px]" : "gap-1")}>
        {days.map((day, index) => (
          <span key={index} data-level={levelOf(day)} className={cn("flex-1 rounded-[2px]", BAR[levelOf(day)])} />
        ))}
      </div>
      {measured > 0 ? (
        <p className="sr-only">
          {t("alternative.measured", { days: measured })}{" "}
          {failures.length === 0
            ? t("alternative.noFailure")
            : failures.map((day) => t(`alternative.${levelOf(day)}`, { date: date(day.date), percent: percent((day.uptime as number) / 1000) })).join(" ")}
        </p>
      ) : null}
      {period ? (
        <div className="mt-2.5 flex justify-between gap-3 text-[14.5px] text-text-2">
          <span>{period}</span>
          <strong className="font-semibold tabular-nums text-text">{value}</strong>
        </div>
      ) : null}
    </div>
  );
}

function Services({ t, locale, data }: { t: StatusTranslator; locale: SeoLocale; data: Measurements }) {
  return (
    <>
      <section aria-labelledby="status-services">
        <h2 id="status-services" className={H2}>{t("services.title")}</h2>
        <ul className="mt-2">
          {SERVICE_IDS.map((id) => {
            const monitor = data.services[id];
            const tone: Tone = !monitor ? "none" : monitor.up ? "ok" : downTone(id);
            const label = !monitor ? t("noMeasurementYet") : monitor.up ? t("state.up") : t(id === "emission" ? "state.delayed" : "state.down");
            return (
              <li key={id} className="border-t border-border py-6 first:border-t-0">
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="text-[19px] font-semibold tracking-[-0.01em]">{t(`services.${id}.name`)}</h3>
                  <State tone={tone} label={label} />
                </div>
                <p className="mt-[3px] text-[15px] text-text-2">{t(`services.${id}.about`)}</p>
                <History t={t} locale={locale} id={id} data={data} size={DESKTOP_DAYS} className="hidden sm:block" />
                <History t={t} locale={locale} id={id} data={data} size={MOBILE_DAYS} className="sm:hidden" />
              </li>
            );
          })}
        </ul>
      </section>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[14.5px] text-text-2">
        {LEGEND.map(([level, shape]) => (
          <li key={level} className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={cn("w-[5px] rounded-[2px]", shape)} />
            {t(`legend.${level}`)}
          </li>
        ))}
      </ul>
    </>
  );
}

const GOVERNMENT_TONE: Record<GovernmentState, Tone> = { ok: "ok", unstable: "warn", unknown: "none" };

function GovernmentSystems({ t, government }: { t: StatusTranslator; government: Government }) {
  const { nfse, sefaz } = government;
  const rows = [
    { key: "nfse", state: nfse, label: t(`government.${nfse}`) },
    { key: "sefaz", state: sefaz.status, label: sefaz.status === "unstable" ? t("government.unstableStates", { count: sefaz.unstableStates }) : t(`government.${sefaz.status}`) },
  ];
  return (
    <section aria-labelledby="status-government">
      <h2 id="status-government" className={H2}>{t("government.title")}</h2>
      <p className="mt-1.5 max-w-[620px] text-[16px] leading-normal text-text-2">{t("government.lead")}</p>
      <ul className="mt-3">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap justify-between gap-x-4 gap-y-1.5 border-t border-border py-4 text-[16px] first:border-t-0">
            <span>{t(`government.${row.key}`)}</span>
            <State tone={GOVERNMENT_TONE[row.state]} label={row.label} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function StatusView({ t, locale, data, government, minutes }: { t: StatusTranslator; locale: SeoLocale; data: Measurements | null; government: Government; minutes: number }) {
  const top = headline(t, locale, data);
  const down = data ? SERVICE_IDS.some((id) => data.services[id] && !data.services[id]?.up) : false;
  const { date } = formatters(locale);
  return (
    <div className="site-ui px-5 pb-16 pt-9 sm:px-6 sm:pb-[104px] sm:pt-[88px]">
      <div className="mx-auto flex max-w-[860px] flex-col gap-11 sm:gap-16">
        <div className="flex items-start gap-3.5 sm:gap-5">
          <span aria-hidden="true" className={cn("mt-[11px] size-4 flex-none rounded-full sm:mt-[22px] sm:size-5", DOT[top.tone])} />
          <div>
            <h1 className="text-balance text-[36px] font-semibold leading-[1.06] tracking-[-0.035em] sm:text-[60px]">{top.title}</h1>
            <p className="mt-3 max-w-[560px] text-[17px] leading-normal text-[#cfcfcf] sm:text-[19px]">{top.lead}</p>
            {data ? <p className="mt-2 text-[15px] text-text-2">{t("checked", { minutes })}</p> : null}
          </div>
        </div>

        {down ? (
          <section aria-labelledby="status-now" className="rounded-xl border border-[#5b5130] bg-[#15130b] p-[18px] sm:px-6 sm:py-[22px]">
            <h2 id="status-now" className="mb-3.5 text-[18px] font-semibold">{t("now.title")}</h2>
            <p className="text-[16px] leading-normal">{t("now.checking")}</p>
          </section>
        ) : null}

        {data ? <Services t={t} locale={locale} data={data} /> : null}

        <GovernmentSystems t={t} government={government} />

        <section aria-labelledby="status-history">
          <h2 id="status-history" className={H2}>{t("history.title")}</h2>
          <ul className="mt-2">
            {STATUS_HISTORY.map((entry) => (
              <li key={`${entry.date}-${entry[locale].title}`} className="border-t border-border py-5 first:border-t-0">
                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                  <h3 className="text-[17px] font-semibold">{entry[locale].title}</h3>
                  <span className="text-[15px] text-text-2">{entry[locale].duration}</span>
                </div>
                <p className="mt-1 text-[15px] leading-[1.55] text-text-2">
                  <time dateTime={entry.date}>{date(entry.date, true)}</time>. {entry[locale].text}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="status-method">
          <h2 id="status-method" className={H2}>{t("method.title")}</h2>
          <p className="mt-2 max-w-[640px] text-[16px] leading-[1.6] text-text-2">{t("method.body")}</p>
        </section>
      </div>
    </div>
  );
}
