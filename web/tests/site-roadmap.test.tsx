// @vitest-environment jsdom
import { cleanup } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

type Messages = Record<string, unknown>;
const lookup = (messages: Messages, path: string): string => {
  const value = path.split(".").reduce<unknown>((node, key) => (node as Messages | undefined)?.[key], messages);
  if (typeof value !== "string") throw new Error(`missing message ${path}`);
  return value;
};

const mocks = vi.hoisted(() => ({ config: vi.fn(), roadmap: vi.fn() }));
vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => {
    const messages = ((locale === "pt" ? pt : en) as Messages)[namespace] as Messages;
    return (key: string) => lookup(messages, key);
  },
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NEXT_NOT_FOUND"); } }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav data-testid="nav" /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer data-testid="footer" /> }));
vi.mock("@/lib/deployment-config", async (original) => ({ ...(await original<typeof import("@/lib/deployment-config")>()), fetchDeploymentConfig: mocks.config }));
vi.mock("@/lib/roadmap-public", async (original) => ({ ...(await original<typeof import("@/lib/roadmap-public")>()), fetchPublicRoadmap: mocks.roadmap }));

import RoadmapPage, { generateMetadata } from "@/app/[locale]/roadmap/page";
import sitemap from "@/app/sitemap";
import nextConfig from "@/next.config";
import { buildLlmsTxt, loadRoadmapForLlms } from "@/lib/llms";
import type { PublicRoadmapItem } from "@/lib/roadmap-public";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";

const CLOUD = { deploymentMode: "cloud", billingEnabled: true, signupMode: "open", turnstileSiteKey: null, turnstileLogin: false };
const SELF = { deploymentMode: "self_hosted", billingEnabled: false, signupMode: "closed", turnstileSiteKey: null, turnstileLogin: false };
const item = (id: string, status: PublicRoadmapItem["status"], over: Partial<PublicRoadmapItem> = {}): PublicRoadmapItem => ({
  id, status, titlePt: `Titulo ${id}`, descriptionPt: `Descricao ${id}`, titleEn: null, descriptionEn: null, likes: 3, launchedAt: null, ...over,
});
const ITEMS = [
  item("a", "idea"),
  item("b", "planned", { titleEn: "Planned in English" }),
  item("c", "in_progress"),
  item("d", "launched", { launchedAt: "2026-12-01T00:00:00.000Z" }),
];
const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const html = async (locale: "pt" | "en") => {
  const messages = locale === "pt" ? pt : en;
  return renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={messages}>{await RoadmapPage(params(locale))}</NextIntlClientProvider>);
};

beforeEach(() => { mocks.config.mockResolvedValue(CLOUD); mocks.roadmap.mockResolvedValue(ITEMS); });
afterEach(() => { cleanup(); mocks.config.mockReset(); mocks.roadmap.mockReset(); });

describe("site roadmap page", () => {
  it("shows the items in the four columns without any button, and a link to the dashboard", async () => {
    const out = await html("pt");
    for (const title of ["Titulo a", "Titulo b", "Titulo c", "Titulo d"]) expect(out).toContain(title);
    for (const column of ["Ideias", "Planejado", "Em andamento", "Lançado"]) expect(out).toContain(column);
    expect(out).toContain("Lançado em dez 2026");
    expect(out).not.toContain("<button");
    expect(out).toContain('href="/app/roadmap"');
    expect(out).toContain("Entrar para curtir ou sugerir");
  });

  it("uses the English text when it exists", async () => {
    const out = await html("en");
    expect(out).toContain("Planned in English");
    expect(out).toContain("Sign in to like or suggest");
    expect(out).toContain("Launched in Dec 2026");
  });

  it("with the API down and nothing cached, says it is unavailable instead of failing", async () => {
    mocks.roadmap.mockResolvedValue(null);
    const out = await html("pt");
    expect(out).toContain("Roadmap indisponível agora");
    expect(out).not.toContain("Titulo a");
    expect(out).toContain('href="/app/roadmap"');
  });

  it("outside the cloud it is a 404 and never reads the list", async () => {
    mocks.config.mockResolvedValue(SELF);
    await expect(RoadmapPage(params("pt"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.roadmap).not.toHaveBeenCalled();
  });

  it("is indexable with canonical and hreflang", async () => {
    const meta = await generateMetadata(params("en"));
    expect(meta.alternates?.canonical).toBe("https://www.corvo.tech/en/roadmap");
    expect(meta.alternates?.languages).toMatchObject({ pt: "https://www.corvo.tech/pt/roadmap" });
  });

  it("is never prerendered nor kept by the CDN: a build without the API must not publish it empty", async () => {
    const route = await import("@/app/[locale]/roadmap/page");
    expect(route).toMatchObject({ dynamic: "force-dynamic" });
    expect(route).not.toHaveProperty("revalidate");
    const headers = await nextConfig.headers!();
    const own = headers.findIndex((rule) => rule.source === "/:locale(en|pt)/roadmap");
    expect(headers[own]?.headers).toEqual([{ key: "Cache-Control", value: expect.stringContaining("no-store") }]);
    expect(own).toBeGreaterThan(headers.findIndex((rule) => rule.source === "/:locale(en|pt)/:path*"));
  });

  it("is a public path of the proxy", () => {
    for (const locale of ["pt", "en"]) {
      const response = proxy(new NextRequest(`https://www.corvo.tech/${locale}/roadmap`));
      expect(response.status).toBeLessThan(300);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-rewrite") ?? "").not.toContain("__not-found");
    }
  });
});

describe("sitemap and llms.txt", () => {
  it("the sitemap lists /roadmap in both languages only in the cloud", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain("https://www.corvo.tech/pt/roadmap");
    expect(urls).toContain("https://www.corvo.tech/en/roadmap");
    mocks.config.mockResolvedValue(SELF);
    const selfUrls = (await sitemap()).map((entry) => entry.url);
    expect(selfUrls.some((url) => url.includes("/roadmap"))).toBe(false);
  });

  it("llms.txt gets only the titles of planned and in progress, in the cloud", async () => {
    const roadmap = await loadRoadmapForLlms("en");
    expect(roadmap).toEqual({ planned: ["Planned in English"], inProgress: ["Titulo c"] });
    const text = buildLlmsTxt("en", roadmap);
    expect(text).toContain("## Roadmap");
    expect(text).toContain("- Planned in English");
    expect(text).toContain("- Titulo c");
    expect(text).not.toContain("Titulo a");
    expect(text).not.toContain("Titulo d");
    expect(buildLlmsTxt("pt", await loadRoadmapForLlms("pt"))).toContain("- Titulo b");
  });

  it("llms.txt has no roadmap outside the cloud or when the list is unavailable", async () => {
    mocks.config.mockResolvedValue(SELF);
    expect(await loadRoadmapForLlms("en")).toBeNull();
    expect(mocks.roadmap).not.toHaveBeenCalled();
    mocks.config.mockResolvedValue(CLOUD);
    mocks.roadmap.mockResolvedValue(null);
    expect(await loadRoadmapForLlms("en")).toBeNull();
    expect(buildLlmsTxt("en", null)).not.toContain("## Roadmap");
    expect(buildLlmsTxt("en")).not.toContain("## Roadmap");
  });
});
