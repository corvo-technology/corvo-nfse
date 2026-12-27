// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import pt from "@/messages/pt.json";
import en from "@/messages/en.json";

type Messages = Record<string, unknown>;
const lookup = (messages: Messages, path: string): string => {
  const value = path.split(".").reduce<unknown>((node, key) => (node as Messages | undefined)?.[key], messages);
  if (typeof value !== "string") throw new Error(`missing message ${path}`);
  return value;
};

vi.mock("next-intl/server", () => ({
  setRequestLocale: () => {},
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => {
    const messages = ((locale === "pt" ? pt : en) as Messages)[namespace] as Messages;
    return (key: string, values?: Record<string, string | number>) =>
      Object.entries(values ?? {}).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), lookup(messages, key));
  },
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/components/site/header", () => ({ SiteHeader: () => <nav data-testid="nav" /> }));
vi.mock("@/components/site/footer", () => ({ SiteFooter: () => <footer data-testid="footer" /> }));

import IntegrationsPage, { generateMetadata as integrationsMeta } from "@/app/[locale]/integrations/page";
import NfePage, { generateMetadata as nfeMeta } from "@/app/[locale]/nf-e/page";
import NfcePage, { generateMetadata as nfceMeta } from "@/app/[locale]/nfc-e/page";
import NfsePage, { generateMetadata as nfseMeta } from "@/app/[locale]/nfs-e/page";
import sitemap from "@/app/sitemap";
import { buildLlmsTxt } from "@/lib/llms";
import { REPO_URL, SELF_HOSTING_URL } from "@/lib/repo";
import { proxy } from "@/proxy";
import { IntegrationsCatalog, type CatalogGroup } from "@/components/marketing/integrations-catalog";

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
afterEach(cleanup);

const LIVE_NAMES = ["Stripe", "Woovi", "AbacatePay", "PushinPay", "Hotmart", "Kiwify", "Eduzz", "Monetizze", "Pagar.me", "Mercado Pago"];
const SOON_NAMES = ["Asaas"];

describe("integrations page", () => {
  it("lists the 11 platforms: the 10 live ones link to sign up and to their page, the 1 other says Em breve", async () => {
    const html = renderToStaticMarkup(await IntegrationsPage(params("pt")));
    for (const name of LIVE_NAMES) expect(html).toContain(`Conectar ${name}`);
    for (const name of SOON_NAMES) {
      expect(html).toContain(name);
      expect(html).not.toContain(`Conectar ${name}`);
    }
    expect(html.match(/Em breve<\/p>/g)).toHaveLength(1);
    for (const id of ["stripe", "woovi", "abacatepay", "pushinpay", "hotmart", "kiwify", "eduzz", "monetizze", "pagarme", "mercadopago"]) expect(html).toContain(`href="/pt/integrations/${id}"`);
    expect(html).toContain("Integrações · 10 no ar, 1 em breve");
    expect(html).toContain('href="/login?mode=signup"');
    expect(html).toContain("pela sua parte");
    expect(html).toContain('href="/pt/api-docs"');
    expect(html).toContain("mailto:contato@corvo.tech");
  });

  it("has a single h1, in English too", async () => {
    const html = renderToStaticMarkup(await IntegrationsPage(params("en")));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Connect Kiwify");
    expect(html).not.toContain("Connect Asaas");
    expect(html).toContain("Coming soon");
  });

  it("is indexable with canonical and hreflang", async () => {
    const meta = await integrationsMeta(params("en"));
    expect(meta.alternates?.canonical).toBe("https://www.corvo.tech/en/integrations");
    expect(meta.alternates?.languages).toMatchObject({ pt: "https://www.corvo.tech/pt/integrations" });
    expect(meta.openGraph?.url).toBe("https://www.corvo.tech/en/integrations");
  });
});

describe("integrations filter", () => {
  const groups: CatalogGroup[] = [
    { id: "pay", title: "Pagamentos", hint: "h1", cards: [{ id: "a", name: "Asaas", initial: "A", pays: "p", emit: "e1", cancel: "c1", extra: "x1", note: "n1", connect: "Conectar Asaas" }] },
    { id: "info", title: "Infoprodutos", hint: "h2", cards: [{ id: "h", name: "Hotmart", initial: "H", pays: "p", emit: "e2", cancel: "c2", extra: "x2", note: "n2", connect: "Conectar Hotmart" }] },
  ];
  const filters = [{ id: "all", label: "Todas" }, { id: "pay", label: "Pagamentos" }, { id: "info", label: "Infoprodutos" }];

  it("shows every group at first and narrows to the one picked, with aria-pressed on the chips", () => {
    render(<IntegrationsCatalog filters={filters} groups={groups} groupLabel="Filtrar" connectHref="/login?mode=signup" />);
    const chips = within(screen.getByRole("group", { name: "Filtrar" }));
    expect(chips.getByRole("button", { name: "Todas" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Asaas")).toBeTruthy();
    expect(screen.getByText("Hotmart")).toBeTruthy();

    fireEvent.click(chips.getByRole("button", { name: "Infoprodutos" }));
    expect(chips.getByRole("button", { name: "Infoprodutos" }).getAttribute("aria-pressed")).toBe("true");
    expect(chips.getByRole("button", { name: "Todas" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText("Asaas")).toBeNull();
    expect(screen.getByText("Hotmart")).toBeTruthy();

    fireEvent.click(chips.getByRole("button", { name: "Todas" }));
    expect(screen.getByText("Asaas")).toBeTruthy();
  });
});

describe("NF-e and NFC-e pages", () => {
  it("NF-e: shows the API example, the lifecycle and the honest test-mode note", async () => {
    const html = renderToStaticMarkup(await NfePage(params("pt")));
    expect(html).toContain("Nota de produto em uma chamada de API.");
    expect(html).toContain("&quot;type&quot;: &quot;nfe&quot;");
    expect(html).toContain("POST /invoices/validate");
    expect(html).toContain("Disponível em teste (homologação). A produção é ligada com NFE_PRODUCTION_ENABLED=true numa instalação própria.");
    expect(html).toContain("O mesmo crédito da NFS-e");
    expect(html).not.toContain("Todos os estados");
    expect(html).toContain('href="/pt/docs/nfe"');
    expect(html).toContain('href="/pt/nfc-e"');
  });

  it("NFC-e: shows the receipt, the comparison table and the honest test-mode note", async () => {
    const html = renderToStaticMarkup(await NfcePage(params("pt")));
    expect(html).toContain("O cupom fiscal do seu caixa, sem impressora fiscal.");
    expect(html).toContain("Contingência off-line");
    expect(html).toContain("Disponível em teste (homologação). A produção é ligada com NFE_PRODUCTION_ENABLED=true numa instalação própria.");
    expect(html).toContain('<th scope="row"');
    expect(html).toContain('href="/pt/nf-e"');
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("NF-e: each lifecycle step shows the API route and the MCP tool that does it", async () => {
    const html = renderToStaticMarkup(await NfePage(params("pt")));
    for (const tool of ["nfe_validate", "nfse_issue", "nfse_get_download_url", "nfe_correct", "nfse_cancel"]) expect(html).toContain(`MCP: ${tool}`);
    expect(html).toContain("por agente de IA (MCP)");
    expect(renderToStaticMarkup(await NfePage(params("en")))).toContain("an AI agent (MCP)");
  });

  it("shows the production note instead of the test note when NFE_PRODUCTION_ENABLED is on", async () => {
    vi.stubEnv("NFE_PRODUCTION_ENABLED", "true");
    try {
      for (const page of [NfePage, NfcePage]) {
        const html = renderToStaticMarkup(await page(params("pt")));
        expect(html).toContain("Disponível em produção, com valor fiscal.");
        expect(html).not.toContain("Produção em breve");
        expect(html).not.toContain("Disponível em teste (homologação)");
        expect(renderToStaticMarkup(await page(params("en")))).toContain("Available in production, with tax value.");
      }
      expect(String((await nfeMeta(params("pt"))).description)).toContain("Disponível em produção.");
      expect(String((await nfceMeta(params("en"))).description)).not.toContain("test mode");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps the test note when NFE_PRODUCTION_ENABLED is off or missing", async () => {
    for (const value of [undefined, "false", ""]) {
      vi.stubEnv("NFE_PRODUCTION_ENABLED", value as string);
      expect(renderToStaticMarkup(await NfePage(params("pt")))).toContain("A produção é ligada com NFE_PRODUCTION_ENABLED=true");
      expect(String((await nfceMeta(params("pt"))).description)).toContain("teste (homologação)");
    }
    vi.unstubAllEnvs();
  });

  it("revalidates, so the switch is read again at runtime instead of frozen at build", async () => {
    for (const path of ["@/app/[locale]/nf-e/page", "@/app/[locale]/nfc-e/page", "@/app/[locale]/page"]) {
      expect((await import(path)).revalidate).toBeGreaterThan(0);
      expect((await import(path)).revalidate).toBeLessThanOrEqual(3600);
    }
  });

  it("both have English copy and canonical URLs", async () => {
    expect(renderToStaticMarkup(await NfePage(params("en")))).toContain("Available in test mode (homologação). Production is turned on with NFE_PRODUCTION_ENABLED=true on your own installation.");
    expect(renderToStaticMarkup(await NfcePage(params("en")))).toContain("Available in test mode (homologação). Production is turned on with NFE_PRODUCTION_ENABLED=true on your own installation.");
    expect((await nfeMeta(params("pt"))).alternates?.canonical).toBe("https://www.corvo.tech/pt/nf-e");
    expect((await nfceMeta(params("en"))).alternates?.canonical).toBe("https://www.corvo.tech/en/nfc-e");
  });
});

describe("NFS-e page", () => {
  it.each([
    ["pt", "Com a Corvo, você emite a nota de serviço (NFS-e)", "Lucro Presumido e Lucro Real não são atendidos."],
    ["en", "With Corvo you issue the Brazilian service invoice (NFS-e)", "Lucro Presumido and Lucro Real are not supported."],
  ])("answers in %s with server-rendered text, a facts table and links", async (locale, lead, regimes) => {
    const html = renderToStaticMarkup(await NfsePage(params(locale)));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(lead);
    expect(html).toContain(regimes);
    expect(html).toContain('<th scope="row"');
    for (const fact of ["POST /v1/invoices", "202", "Idempotency-Key", "nfse.invoice.authorized", "AGPL-3.0"]) expect(html).toContain(fact);
    for (const path of ["docs", "docs/municipalities", "pricing", "faq", "nf-e", "nfc-e"]) expect(html).toContain(`href="/${locale}/${path}"`);
    expect(html).toContain(`href="${REPO_URL}"`);
    expect(html).toContain(`href="${SELF_HOSTING_URL}"`);
    // NFS-e has no `type` in the request, and the page copies no price.
    expect(html).not.toContain("&quot;type&quot;:");
    expect(html).not.toContain("R$");
  });

  it("has a canonical URL per language and is listed in llms.txt", async () => {
    for (const locale of ["pt", "en"] as const) {
      expect((await nfseMeta(params(locale))).alternates?.canonical).toBe(`https://www.corvo.tech/${locale}/nfs-e`);
      expect(buildLlmsTxt(locale)).toContain(`https://www.corvo.tech/${locale}/nfs-e)`);
    }
  });
});

describe("routing", () => {
  it("lists the product pages in the sitemap in both languages", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const path of ["integrations", "nfs-e", "nf-e", "nfc-e"]) {
      expect(urls).toContain(`https://www.corvo.tech/pt/${path}`);
      expect(urls).toContain(`https://www.corvo.tech/en/${path}`);
    }
  });

  it("a page that is not public still gets the 404 rewrite", () => {
    expect(proxy(new NextRequest("https://www.corvo.tech/pt/nope")).headers.get("x-middleware-rewrite")).toContain("__not-found");
  });

  it.each(["/pt/integrations", "/en/integrations", "/pt/nfs-e", "/en/nfs-e", "/pt/nf-e", "/en/nfc-e"])("%s is public: no redirect to login", (path) => {
    const response = proxy(new NextRequest(`https://www.corvo.tech${path}`));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite") ?? "").not.toContain("__not-found");
  });
});
