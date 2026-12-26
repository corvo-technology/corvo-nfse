import { describe, expect, it } from "vitest";
import { getDocsTree } from "@/lib/docs/registry";
import { buildLlmsFull } from "@/lib/llms";

const page = (locale: "en" | "pt") => JSON.stringify(getDocsTree(locale)?.pages.office);

describe.each(["en", "pt"] as const)("office mode in the docs (%s)", (locale) => {
  it("lists the API routes", () => {
    const docs = page(locale);
    for (const route of ["/v1/settings", "/v1/certificates", "/v1/certificates/:id/replace", "/v1/certificates/:id", "/v1/companies/:id", "/v1/companies/batch", "proxyStatus=problem", "/v1/companies/:id/dps-sequence"])
      expect(docs).toContain(route);
  });

  it("lists the MCP tools and the proxy_status filter", () => {
    const docs = page(locale);
    for (const tool of ["workspace_settings_update", "certificate_upload", "tax_id", "certificate_list", "certificate_replace", "company_create", "company_update", "certificate_id", "company_create_batch", "company_list", "proxy_status"])
      expect(docs).toContain(tool);
  });

  it("says it ships off and needs a release, and that the government behaviour is in validation", () => {
    const docs = page(locale);
    expect(docs).toContain("NFSE_PROXY_MODE_ENABLED");
    expect(docs).toContain("ERROR_PROXY_MODE_UNAVAILABLE");
    expect(docs).toMatch(locale === "pt" ? /em validação/ : /in validation/);
  });

  it("says the batch row codes carry no ERROR_ prefix", () => {
    const docs = page(locale);
    expect(docs).toContain("SIMPLES_RATE_REQUIRED");
    expect(docs).toMatch(locale === "pt" ? /sem o prefixo `ERROR_`/ : /without the `ERROR_` prefix/);
  });

  it("says NF-e and NFC-e need the own certificate", () => {
    const docs = page(locale);
    expect(docs).toContain("NFC-e");
    expect(docs).toContain("ERROR_PROXY_CERTIFICATE_NOT_ALLOWED");
    expect(docs).toMatch(locale === "pt" ? /certificado próprio/ : /own certificate/);
  });

  it("is part of llms-full.txt and never shows a CPF or CNPJ of a holder", () => {
    expect(buildLlmsFull(locale)).toContain(getDocsTree(locale)!.pages.office.title);
    expect(page(locale)).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
  });
});
