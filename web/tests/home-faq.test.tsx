// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FaqSection } from "@/components/site/faq";
import { faqMarkdown, faqPageJsonLd } from "@/lib/landing-faq";
import { fetchNfeStatus } from "@/lib/nfe-availability";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const wrap = (locale: "en" | "pt") => render(<NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}><FaqSection /></NextIntlClientProvider>);

afterEach(cleanup);

const rows = (container: HTMLElement) => [...container.querySelectorAll("details")];

describe("home FAQ", () => {
  it.each(["pt", "en"] as const)("starts with only the first of five open, with every answer in the HTML, in %s", (locale) => {
    const { container } = wrap(locale);
    expect(rows(container)).toHaveLength(5);
    expect(rows(container).map((row) => row.open)).toEqual([true, false, false, false, false]);
    for (const row of rows(container)) expect(row.querySelector("summary h3")).toBeTruthy();
    for (const row of rows(container)) expect(row.querySelector("p")?.textContent?.trim().length).toBeGreaterThan(40);
  });

  it("each answer links to where it goes deeper, in the visitor's language", () => {
    wrap("pt");
    const link = (label: string) => screen.getByRole("link", { name: label }).getAttribute("href");
    expect(link("Ver a lista de municípios")).toBe("/pt/docs/municipalities");
    expect(link("Ver o guia de início")).toBe("/pt/docs");
    expect(link("Conhecer a NF-e")).toBe("/pt/nf-e");
    expect(link("Conhecer a NFC-e")).toBe("/pt/nfc-e");
    expect(link("Ver como conectar")).toBe("/pt/docs/payment-integrations");
    expect(link("Ver os preços")).toBe("/pt/pricing");
  });

  it.each(["pt", "en"] as const)("the types answer follows NFE_PRODUCTION_ENABLED, in the page, the schema and llms.txt, in %s", (locale) => {
    const test = (locale === "pt" ? pt : en).LandingFaq.items.types.aTest;
    const answer = () => rows(wrap(locale).container)[0].querySelector("p")!.textContent!;
    expect(answer()).toContain(test);
    expect(faqMarkdown(locale)).toContain(test);
    expect(answer()).not.toContain("NFE_PRODUCTION_ENABLED");
    cleanup();
    vi.stubEnv("NFE_PRODUCTION_ENABLED", "true");
    try {
      expect(answer()).not.toContain(test);
      expect(faqMarkdown(locale)).not.toContain(test);
      expect(JSON.stringify(faqPageJsonLd(locale))).not.toContain(test);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["pt", "en"] as const)("says nothing about test mode while the API does not answer, in %s", async (locale) => {
    const test = (locale === "pt" ? pt : en).LandingFaq.items.types.aTest;
    vi.stubEnv("API_BASE_URL", "http://api.internal:3000");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    try {
      expect(await fetchNfeStatus()).toBe("unknown");
      expect(JSON.stringify(faqPageJsonLd(locale, "unknown"))).not.toContain(test);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ deploymentMode: "self_hosted", billingEnabled: false }))));
      expect(await fetchNfeStatus()).toBe("test");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it.each(["pt", "en"] as const)("the structured data says exactly what the visible FAQ says in %s", (locale) => {
    const { container } = wrap(locale);
    const visible = rows(container).map((row) => ({ question: row.querySelector("h3")!.textContent!.trim(), answer: row.querySelector("p")!.textContent!.trim() }));
    const entities = (faqPageJsonLd(locale).mainEntity as { name: string; acceptedAnswer: { text: string } }[]).map((entity) => ({ question: entity.name, answer: entity.acceptedAnswer.text }));
    expect(entities).toEqual(visible);
  });

  it.each(["pt", "en"] as const)("llms.txt and llms-full.txt carry the same questions in %s, with their links", async (locale) => {
    const { buildLlmsFull, buildLlmsTxt } = await import("@/lib/llms");
    const markdown = faqMarkdown(locale);
    for (const entity of faqPageJsonLd(locale).mainEntity as { name: string }[]) {
      expect(markdown).toContain(`### ${entity.name}`);
      expect(buildLlmsTxt(locale)).toContain(entity.name);
      expect(buildLlmsFull(locale)).toContain(entity.name);
    }
    expect(buildLlmsTxt(locale)).toContain(`https://www.corvo.tech/${locale}/docs/municipalities`);
  });
});
