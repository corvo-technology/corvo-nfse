// @vitest-environment jsdom
import { cleanup, render, within } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ config: vi.fn() }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: "SiteStatusPage" }) =>
    createTranslator({ locale, messages: locale === "pt" ? pt : en, namespace }),
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav data-testid="nav" /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer data-testid="footer" /> }));
vi.mock("@/lib/deployment-config", async (original) => ({ ...(await original<typeof import("@/lib/deployment-config")>()), fetchDeploymentConfig: mocks.config }));

import StatusPage, { generateMetadata } from "@/app/[locale]/status/page";
import sitemap from "@/app/sitemap";
import { fetchMeasurements, parseGovernment, parseMeasurements, resetStatusCache, summarize, type Monitor } from "@/lib/status";

/** An invented answer in the shape of the monitoring service: 90 days ending on 2026-12-28. */
const DAYS = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2026, 8, 30 + i)).toISOString().slice(0, 10));

interface Fake {
  name: string;
  since?: string;
  up?: boolean;
  /** Ratios other than 100, by date. */
  ratios?: Record<string, string>;
}

function monitor({ name, since = "2026-09-30", up = true, ratios = {} }: Fake) {
  return {
    name,
    createdAt: `${since} 12:59:23`,
    statusClass: up ? "success" : "danger",
    dailyRatios: DAYS.map((date) => ({ ratio: date < since ? "0.000" : (ratios[date] ?? "100.000"), label: "not shown" })),
    "30dRatio": { ratio: "1.000" },
    "90dRatio": { ratio: "1.000" },
    lastDowntime: { date: "2026-12-22 03:00:00", duration: 20100 },
  };
}

const answer = (...monitors: Fake[]) => ({ days: DAYS, psp: { monitors: monitors.map(monitor) } });
const API: Fake = { name: "Corvo API", since: "2026-10-19", ratios: { "2026-12-22": "76.735" } };
const PANEL: Fake = { name: "Corvo Painel" };
const EMISSION: Fake = { name: "Corvo Emissão" };
const HEALTHY = { nfse: "ok", sefaz: { status: "ok", unstableStates: 0 } };

let monitors: unknown;
let government: unknown;
const fetchMock = vi.fn(async (input: string | URL) => {
  const body = String(input).includes("uptimerobot") ? monitors : government;
  if (body instanceof Error) throw body;
  return new Response(typeof body === "string" ? body : JSON.stringify(body));
});

async function page(locale: "pt" | "en" = "pt") {
  const view = render(
    <NextIntlClientProvider locale={locale} messages={locale === "pt" ? pt : en}>
      {await StatusPage({ params: Promise.resolve({ locale }) })}
    </NextIntlClientProvider>,
  );
  const text = () => view.container.textContent ?? "";
  const heading = () => view.getByRole("heading", { level: 1 }).textContent;
  const service = (name: string) => view.getByRole("heading", { level: 3, name }).closest("li") as HTMLElement;
  return { ...view, text, heading, service };
}

beforeEach(() => {
  resetStatusCache();
  vi.stubGlobal("fetch", fetchMock);
  mocks.config.mockResolvedValue({ deploymentMode: "cloud" });
  monitors = answer(API, PANEL, EMISSION);
  government = HEALTHY;
});
afterEach(() => {
  cleanup();
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("/status with everything up", () => {
  it("says so in Portuguese, naming what is measured", async () => {
    const view = await page();
    expect(view.heading()).toBe("Tudo no ar");
    expect(view.text()).toContain("API, painel e emissão de notas funcionando.");
    expect(view.text()).toContain("Conferido há menos de 1 minuto");
    expect(view.queryByRole("heading", { name: "O que está acontecendo" })).toBeNull();
    expect(view.text()).toContain("22 de dezembro de 2026. A API ficou fora do ar e voltou no mesmo dia.");
    expect(view.text()).toContain("Cerca de 5h35");
  });

  it("says so in English", async () => {
    const view = await page("en");
    expect(view.heading()).toBe("All systems up");
    expect(view.text()).toContain("API, dashboard, and invoice issuing working.");
    expect(view.text()).toContain("December 22, 2026. The API was down and came back the same day.");
  });

  it("shows 90 days on a computer and 30 on a phone, each with an accessible name", async () => {
    const view = await page();
    const api = within(view.service("API"));
    const [desktop, mobile] = api.getAllByRole("img");
    expect(desktop.children).toHaveLength(90);
    expect(mobile.children).toHaveLength(30);
    // Since 19 October there are 71 measured days: 70 full and one at 76.735%.
    expect(desktop.getAttribute("aria-label")).toBe("API: 99,67% no ar");
    expect(mobile.getAttribute("aria-label")).toBe("API: 99,22% no ar");
    expect(view.service("API").textContent).toContain("Desde 19 de outubro");
    expect(view.service("API").textContent).toContain("Últimos 30 dias");
    expect(view.service("API").textContent).toContain("Falha longa em 22 de dezembro: 76,74% no ar.");
  });

  it("leaves the days before the monitor existed grey and out of the account", async () => {
    const view = await page();
    const bars = within(view.service("API")).getAllByRole("img")[0].children;
    const levels = [...bars].map((bar) => bar.getAttribute("data-level"));
    expect(levels.filter((level) => level === "none")).toHaveLength(19);
    expect(levels.filter((level) => level === "long")).toHaveLength(1);
    expect(levels.filter((level) => level === "ok")).toHaveLength(70);
  });

  it("shows Medindo with less than 7 measured days", async () => {
    monitors = answer(API, { ...PANEL, since: "2026-12-23" }, { ...EMISSION, since: "2026-12-28" });
    const view = await page();
    expect(within(view.service("Painel")).getAllByRole("img")[0].getAttribute("aria-label")).toBe("Painel: Medindo");
    expect(view.service("Emissão de notas").textContent).toContain("Desde 28 de dezembro");
    expect(view.service("Emissão de notas").textContent).not.toContain("%");
  });

  it("shows a missing monitor without touching the top, which only names what is measured", async () => {
    monitors = answer(API, { name: "Another product", up: false });
    const view = await page();
    expect(view.heading()).toBe("Tudo no ar");
    expect(view.text()).toContain("API funcionando.");
    expect(view.service("Painel").textContent).toContain("Sem medição ainda");
    expect(view.service("Emissão de notas").textContent).toContain("Sem medição ainda");
    expect(view.text()).not.toContain("Another product");
    expect(view.queryByRole("heading", { name: "O que está acontecendo" })).toBeNull();
  });
});

describe("/status with a problem", () => {
  it.each([
    [[{ ...API, up: false }, PANEL, EMISSION], "API fora do ar", "API", "Fora do ar"],
    [[API, { ...PANEL, up: false }, EMISSION], "Painel fora do ar", "Painel", "Fora do ar"],
    [[API, PANEL, { ...EMISSION, up: false }], "Emissão de notas com atraso", "Emissão de notas", "Com atraso"],
  ])("changes the top and explains (%#)", async (fakes, title, name, label) => {
    monitors = answer(...fakes);
    const view = await page();
    expect(view.heading()).toBe(title);
    expect(view.service(name).textContent).toContain(label);
    const now = view.getByRole("heading", { name: "O que está acontecendo" }).closest("section") as HTMLElement;
    // No time of day: the time zone of the source's dates is not known.
    expect(now.textContent).toBe("O que está acontecendoEstamos verificando.");
  });

  it("lists more than one service", async () => {
    monitors = answer({ ...API, up: false }, PANEL, { ...EMISSION, up: false });
    const view = await page();
    expect(view.heading()).toBe("Problema em mais de um serviço");
    expect(view.text()).toContain("API e emissão de notas com problema.");
  });
});

describe("/status when the measurements cannot be read", () => {
  const broken: [string, () => unknown][] = [
    ["no answer", () => new Error("timeout")],
    ["not JSON", () => "<html>maintenance</html>"],
    ["another shape", () => ({ data: [] })],
    ["a ratio that is not a number", () => answer({ ...API, ratios: { "2026-12-22": "<b>" } })],
    ["ratios that do not match the days", () => ({ ...answer(API), days: DAYS.slice(1) })],
    ["none of Corvo's monitors", () => answer({ name: "Another product" })],
  ];
  it.each(broken)("says it, never that all is up (%s)", async (_name, body) => {
    monitors = body();
    const view = await page();
    expect(view.heading()).toBe("Não conseguimos ler as medições agora");
    expect(view.text()).not.toContain("Tudo no ar");
    expect(view.text()).not.toContain("Conferido");
    expect(view.queryByRole("img")).toBeNull();
    // The rest of the page does not depend on the measurements.
    expect(view.text()).toContain("Sistemas do governo");
    expect(view.text()).toContain("API fora do ar");
  });
});

describe("/status government systems", () => {
  it("shows an unstable Sefaz without changing the top or the percentages", async () => {
    government = { nfse: "unstable", sefaz: { status: "unstable", unstableStates: 1 } };
    const view = await page();
    expect(view.heading()).toBe("Tudo no ar");
    expect(view.text()).toContain("Instável em 1 estado");
    expect(within(view.service("API")).getAllByRole("img")[0].getAttribute("aria-label")).toBe("API: 99,67% no ar");
    expect(view.queryByRole("heading", { name: "O que está acontecendo" })).toBeNull();
  });

  it.each([
    ["unknown", { nfse: "unknown", sefaz: { status: "unknown", unstableStates: 0 } }],
    ["a failed request", new Error("down")],
    ["an unexpected answer", { nfse: "<script>", sefaz: null }],
  ])("says there is no reading (%s)", async (_name, body) => {
    government = body;
    const view = await page();
    expect(view.getAllByText("Sem medição agora")).toHaveLength(2);
    expect(view.text()).not.toContain("<script>");
  });
});

describe("/status on a self-hosted instance", () => {
  it("does not exist, by what the API says or by the web's own setting", async () => {
    mocks.config.mockResolvedValue({ deploymentMode: "self_hosted" });
    await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
    mocks.config.mockResolvedValue({ deploymentMode: "cloud" });
    vi.stubEnv("DEPLOYMENT_MODE", "self_hosted");
    await expect(page()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is listed in the sitemap of the cloud only", async () => {
    const urls = async () => (await sitemap()).map((entry) => entry.url);
    expect(await urls()).toContain("https://www.corvo.tech/pt/status");
    mocks.config.mockResolvedValue({ deploymentMode: "self_hosted" });
    expect(await urls()).not.toContain("https://www.corvo.tech/pt/status");
  });
});

describe("/status metadata", () => {
  it.each(["pt", "en"] as const)("fits the search result limits without additions (%s)", async (locale) => {
    const { description, title } = await generateMetadata({ params: Promise.resolve({ locale }) });
    const written = (locale === "pt" ? pt : en).SiteStatusPage.meta.description;
    expect(description).toBe(written);
    expect(written.length).toBeGreaterThanOrEqual(120);
    expect(written.length).toBeLessThanOrEqual(160);
    expect(`${String(title)} | Corvo`.length).toBeGreaterThanOrEqual(30);
    expect(`${String(title)} | Corvo`.length).toBeLessThanOrEqual(60);
  });
});

describe("status data", () => {
  const days = (ratios: (number | null)[]): Monitor => ({ up: true, days: ratios.map((uptime, i) => ({ date: DAYS[i], uptime })) });

  it("rounds down: 99.996 never becomes 100", () => {
    const seven = days([99_996, 99_996, 99_996, 99_996, 99_996, 99_996, 99_996]);
    expect(summarize(seven, 90).percentage).toBe(99.99);
    expect(summarize(days(Array(7).fill(100_000)), 90).percentage).toBe(100);
    expect(summarize(days([...Array(29).fill(100_000), 99_999]), 30).percentage).toBe(99.99);
  });

  it("gives a percentage from the seventh measured day", () => {
    expect(summarize(days([null, ...Array(6).fill(100_000)]), 90).percentage).toBeNull();
    expect(summarize(days(Array(7).fill(100_000)), 90).percentage).toBe(100);
  });

  it("reads only the exact names and refuses a changed format", () => {
    const read = parseMeasurements(answer({ name: "corvo api" }, PANEL), 0);
    expect(read?.services.api).toBeNull();
    expect(read?.services.dashboard?.days).toHaveLength(90);
    expect(parseMeasurements({ days: ["x"], psp: { monitors: [] } }, 0)).toBeNull();
    expect(parseGovernment({ nfse: "ok", sefaz: { status: "unstable", unstableStates: 0 } })).toBeNull();
  });

  it("keeps the measurements for a minute and then reads them again", async () => {
    vi.useFakeTimers({ now: 0 });
    try {
      await fetchMeasurements();
      vi.setSystemTime(59_000);
      await fetchMeasurements();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.setSystemTime(61_000);
      await fetchMeasurements();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
