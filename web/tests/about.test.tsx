import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({ setRequestLocale: () => {} }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/landing/nav", () => ({ Nav: () => <nav /> }));
vi.mock("@/components/landing/footer", () => ({ Footer: () => <footer /> }));

import AboutPage, { generateMetadata } from "@/app/[locale]/about/page";
import sitemap from "@/app/sitemap";
import { COMPANY_NAME, COMPANY_TAX_ID } from "@/lib/company";
import { buildLlmsTxt } from "@/lib/llms";
import { AVULSO_UNIT_CENTS, PLANS, chargeTotalCents } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { siteFaqItems } from "@/lib/site-faq";
import { proxy } from "@/proxy";

const LOCALES = ["pt", "en"] as const;
const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const render = async (locale: string) => renderToStaticMarkup(await AboutPage(params(locale)));
const NOT_A_PRODUCT_STATE = /em teste|\bbeta\b|homologa|in test mode/i;

afterEach(() => vi.unstubAllEnvs());

describe("/about facts page", () => {
  it.each(LOCALES)("is public and in the sitemap (%s)", async (locale) => {
    const response = proxy(new NextRequest(`https://www.corvo.tech/${locale}/about`));
    expect(response.status).toBeLessThan(300);
    expect(response.headers.get("x-middleware-rewrite") ?? "").not.toContain("__not-found");
    const entry = (await sitemap()).find((item) => item.url === `https://www.corvo.tech/${locale}/about`);
    expect(entry?.lastModified).toBe("2026-12-16");
  });

  it.each(LOCALES)("shows the prices of the plan catalog, the license and the related links (%s)", async (locale) => {
    const html = await render(locale);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).not.toContain("<img");
    for (const plan of PLANS) {
      for (const cents of [plan.monthlyCents, plan.annualMonthlyCents, chargeTotalCents(plan, "annual")]) expect(html).toContain(brl(cents));
    }
    expect(html).toContain(brl(AVULSO_UNIT_CENTS));
    expect(html).toContain("AGPL-3.0");
    for (const path of ["faq", "pricing", "docs", "api-docs", "ai", "nf-e", "nfc-e"]) expect(html).toContain(`href="/${locale}/${path}"`);
    expect(html).toContain(`href="${locale === "pt" ? "/pt" : ""}/llms.txt"`);
  });

  it.each(LOCALES)("never calls the product test or beta, with the NF-e switch on or off (%s)", async (locale) => {
    for (const value of ["true", "false"]) {
      vi.stubEnv("NFE_PRODUCTION_ENABLED", value);
      expect(await render(locale)).not.toMatch(NOT_A_PRODUCT_STATE);
      expect(JSON.stringify(await generateMetadata(params(locale)))).not.toMatch(NOT_A_PRODUCT_STATE);
    }
  });

  it.each(LOCALES)("names the same company as the FAQ and is listed in llms.txt (%s)", async (locale) => {
    expect(await render(locale)).toContain(`${COMPANY_NAME} (CNPJ ${COMPANY_TAX_ID})`);
    const answer = siteFaqItems(locale).find((item) => item.id === "quem-esta-por-tras")!.answer;
    expect(answer).toContain(COMPANY_NAME);
    expect(answer).toContain(COMPANY_TAX_ID);
    expect(buildLlmsTxt(locale)).toContain(`(https://www.corvo.tech/${locale}/about)`);
    expect(buildLlmsTxt(locale)).toContain(locale === "pt" ? "fatos oficiais" : "official facts");
  });

  it("is linked from the footer in both languages", () => {
    const footer = readFileSync("components/landing/footer.tsx", "utf8");
    expect(footer).toContain("href={`/${locale}/about`}");
    expect(footer).toContain('t("about")');
    expect(pt.Footer.about).toBe("Sobre");
    expect(en.Footer.about).toBe("About");
  });

  it.each(LOCALES)("has canonical, the title and a description inside the limits (%s)", async (locale) => {
    const metadata = await generateMetadata(params(locale));
    expect(metadata.alternates?.canonical).toBe(`https://www.corvo.tech/${locale}/about`);
    expect((metadata.title as { absolute: string }).absolute).not.toContain("—");
    expect(String(metadata.description).length).toBeGreaterThanOrEqual(120);
    expect(String(metadata.description).length).toBeLessThanOrEqual(160);
    expect(String(metadata.description)).not.toContain("…");
  });
});
