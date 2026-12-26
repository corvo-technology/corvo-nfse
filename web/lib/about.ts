import { COMPANY_NAME, COMPANY_TAX_ID } from "@/lib/company";
import { nfeProductionEnabled } from "@/lib/nfe-availability";
import { paidPlanOffers } from "@/lib/pricing-jsonld";
import { REPO_URL, SELF_HOSTING_URL } from "@/lib/repo";
import { SDKS, sdkRepoUrl } from "@/lib/sdks";
import { SITE_NAME, SITE_URL, pageUrl, type SeoLocale } from "@/lib/seo";
import { CONTACT_EMAIL } from "@/lib/structured-data";

/**
 * The facts page (/pt/about and /en/about): short, official statements about Corvo for search engines
 * and AI assistants. Every fact is backed by the site FAQ, llms.txt, the docs or SELF_HOSTING.md;
 * prices are not here, the page reads them from the plan catalog.
 */
export const ABOUT_PATH = "/about";
/** Date of the last real content change: shown on the page and used by the sitemap. */
export const ABOUT_UPDATED_AT = "2026-12-16";

export const API_BASE_URL = "https://api.corvo.tech/v1";
export const MCP_URL = "https://api.corvo.tech/mcp";

export interface AboutValue {
  text: string;
  /** Absolute URL or mailto. */
  href?: string;
}

export interface AboutRow {
  id: string;
  label: string;
  values: AboutValue[];
}

export function aboutCopy(locale: SeoLocale) {
  const pt = locale === "pt";
  return {
    metaTitle: pt ? "Sobre a Corvo: fatos sobre a API de nota fiscal" : "About Corvo: facts about the invoice API",
    metaDescription: pt
      ? "Fatos oficiais sobre a Corvo: API REST e servidor MCP para emitir NFS-e, NF-e e NFC-e, para MEI e Simples Nacional. Código aberto (AGPL-3.0)."
      : "Official facts about Corvo: a REST API and MCP server to issue NFS-e, NF-e and NFC-e for MEI and Simples Nacional. Open source (AGPL-3.0).",
    crumb: pt ? "Sobre" : "About",
    title: pt ? "Sobre a Corvo: fatos" : "About Corvo: facts",
    lead: pt
      ? "A Corvo é uma API REST e um servidor MCP para emitir nota fiscal no Brasil: NFS-e (serviços), NF-e (mercadorias) e NFC-e (varejo), para empresas MEI e do Simples Nacional. É código aberto sob a licença AGPL-3.0 e pode ser usada na nuvem, em corvo.tech, ou hospedada no seu próprio servidor."
      : "Corvo is a REST API and MCP server to issue Brazilian invoices: NFS-e (services), NF-e (goods) and NFC-e (retail), for MEI and Simples Nacional companies. It is open source under the AGPL-3.0 license and can be used in the cloud, at corvo.tech, or self-hosted on your own server.",
    updated: pt ? "Atualizado em" : "Updated on",
    updatedDate: pt ? ABOUT_UPDATED_AT.split("-").reverse().join("/") : ABOUT_UPDATED_AT,
    facts: { title: pt ? "Fatos" : "Facts", topic: pt ? "Tema" : "Topic", fact: pt ? "Fato" : "Fact" },
    prices: {
      title: pt ? "Preços da Corvo Cloud" : "Corvo Cloud pricing",
      plan: pt ? "Plano" : "Plan",
      notes: pt ? "Notas por mês" : "Invoices a month",
      monthly: pt ? "Mensal" : "Monthly",
      annualMonthly: pt ? "Anual, por mês" : "Annual, per month",
      annualTotal: pt ? "Anual, total no ano" : "Annual, yearly total",
      single: pt ? "Nota avulsa (sem plano)" : "Single invoice (no plan)",
      singleNote: (unit: string, min: number) =>
        pt ? `${unit} por nota, mínimo de ${min} por compra` : `${unit} per invoice, at least ${min} per purchase`,
      free: pt
        ? "As 5 primeiras notas são grátis, sem cartão. Não há cobrança de excedente. Hospedando você mesmo, o software é gratuito: você paga o seu servidor."
        : "The first 5 invoices are free, with no card. There is no overage billing. Self-hosted, the software is free: you pay for your server.",
      link: pt ? "Ver a página de preços" : "See the pricing page",
    },
    links: { title: pt ? "Páginas relacionadas" : "Related pages" },
  };
}

/** `live`: NF-e and NFC-e issue in production on this installation (NFE_PRODUCTION_ENABLED). */
export function aboutFacts(locale: SeoLocale, live = nfeProductionEnabled()): AboutRow[] {
  const pt = locale === "pt";
  const row = (id: string, label: string, ...values: (string | AboutValue)[]): AboutRow => ({
    id,
    label,
    values: values.map((value) => (typeof value === "string" ? { text: value } : value)),
  });
  const production = live
    ? pt
      ? "NF-e e NFC-e emitem em produção, com valor fiscal."
      : "NF-e and NFC-e issue in production, with fiscal value."
    : pt
      ? "Nesta instalação, a emissão de NF-e e NFC-e em produção está desligada; liga-se com NFE_PRODUCTION_ENABLED=true."
      : "On this installation, NF-e and NFC-e production issuing is off; turn it on with NFE_PRODUCTION_ENABLED=true.";

  return [
    row(
      "product",
      pt ? "Produto" : "Product",
      pt ? "API REST, servidor MCP e painel web para emitir nota fiscal." : "REST API, MCP server and web dashboard to issue invoices.",
    ),
    row(
      "documents",
      pt ? "Documentos fiscais suportados" : "Supported fiscal documents",
      pt ? "NFS-e (nota de serviço, padrão nacional)" : "NFS-e (service invoice, national standard)",
      pt ? "NF-e (nota de produto, modelo 55)" : "NF-e (goods invoice, model 55)",
      pt ? "NFC-e (venda ao consumidor, modelo 65)" : "NFC-e (retail consumer receipt, model 65)",
      production,
    ),
    row(
      "audience",
      pt ? "Para quem é" : "Who it is for",
      pt ? "Empresas MEI e do Simples Nacional (ME e EPP)." : "MEI and Simples Nacional companies (ME and EPP).",
      pt ? "Desenvolvedores, SaaS e ERPs que emitem nota em nome dessas empresas." : "Developers, SaaS products and ERPs that issue invoices on their behalf.",
      pt ? "Contadores que cuidam de várias empresas." : "Accountants who look after many companies.",
    ),
    row(
      "limits",
      pt ? "Para quem não é e limites" : "Who it is not for, and limits",
      pt ? "Não atende Lucro Presumido, Lucro Real nem outros regimes." : "Does not serve Lucro Presumido, Lucro Real or other tax regimes.",
      pt ? "Não gera a guia do DAS e não é um órgão do governo." : "Does not generate the DAS payment slip and is not a government body.",
      pt ? "Para emitir, a empresa precisa de certificado digital A1." : "To issue, the company needs an A1 digital certificate.",
      pt
        ? "NFS-e: só em municípios que estão no ambiente nacional."
        : "NFS-e: only in municipalities that are in the national environment.",
      pt
        ? "NF-e: todos os estados. NFC-e: todos os estados, menos AM e MA. As duas exigem inscrição estadual habilitada na SEFAZ."
        : "NF-e: every state. NFC-e: every state except AM and MA. Both need a state registration enabled at the SEFAZ.",
      pt
        ? "Modo escritório (contador com certificado de procurador): só NFS-e."
        : "Office mode (accountant with a procurator certificate): NFS-e only.",
    ),
    row(
      "rest",
      pt ? "Integração por API REST" : "REST API integration",
      `${pt ? "URL base" : "Base URL"}: ${API_BASE_URL}`,
      pt ? "Autenticação pelo header X-API-Key." : "Authentication with the X-API-Key header.",
      { text: pt ? "Contrato OpenAPI" : "OpenAPI contract", href: `${SITE_URL}/openapi.json` },
    ),
    row("mcp", pt ? "Integração por IA (MCP)" : "AI integration (MCP)", `${pt ? "Servidor MCP" : "MCP server"}: ${MCP_URL}`),
    row("sdks", pt ? "SDKs oficiais" : "Official SDKs", ...SDKS.map((sdk) => ({ text: sdk.name, href: sdkRepoUrl(sdk) }))),
    row(
      "hosting",
      pt ? "Onde roda" : "Where it runs",
      pt ? "Corvo Cloud, em corvo.tech." : "Corvo Cloud, at corvo.tech.",
      { text: pt ? "Self-hosted com Docker Compose (guia SELF_HOSTING.md)" : "Self-hosted with Docker Compose (SELF_HOSTING.md guide)", href: SELF_HOSTING_URL },
    ),
    row("license", pt ? "Licença" : "License", pt ? "Código aberto, AGPL-3.0." : "Open source, AGPL-3.0."),
    row("repository", pt ? "Repositório" : "Repository", { text: REPO_URL, href: REPO_URL }),
    row("company", pt ? "Empresa" : "Company", `${COMPANY_NAME} (CNPJ ${COMPANY_TAX_ID})`),
    row("contact", pt ? "Contato" : "Contact", { text: CONTACT_EMAIL, href: `mailto:${CONTACT_EMAIL}` }),
  ];
}

/**
 * schema.org AboutPage about the Organization the layout declares, with the same `#software` entity as
 * the home page and one Offer per plan from the catalog.
 */
export function aboutJsonLd(locale: SeoLocale): Record<string, unknown> {
  const copy = aboutCopy(locale);
  const url = pageUrl(locale, ABOUT_PATH);
  const organization = { "@id": `${SITE_URL}/#organization` };
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "AboutPage",
        "@id": `${url}#about`,
        url,
        name: copy.title,
        description: copy.lead,
        inLanguage: locale === "pt" ? "pt-BR" : "en",
        dateModified: ABOUT_UPDATED_AT,
        isPartOf: { "@id": `${SITE_URL}/#website` },
        about: organization,
        mainEntity: { "@id": `${SITE_URL}/#software` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#software`,
        name: SITE_NAME,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web",
        description: copy.lead,
        license: "https://www.gnu.org/licenses/agpl-3.0.html",
        provider: organization,
        offers: paidPlanOffers(locale),
      },
    ],
  };
}
