import { describe, expect, it, vi } from "vitest";
import { generateMetadata as brandMetadata } from "@/app/[locale]/brand/page";
import { generateMetadata as homeMetadata } from "@/app/[locale]/page";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { DOC_SLUGS } from "@/lib/docs/registry";
import { getDocsTree } from "@/lib/docs/registry";
import { sectionToMarkdown } from "@/lib/docs/to-markdown";
import { SITE_COPY, fitDescription, fitTitle, localizedAlternates, pageMetadata, pageUrl } from "@/lib/seo";

// Every public page is listed with the referral program on; referral-public.test.tsx covers it off.
vi.mock("@/lib/referral-rules", () => ({ fetchReferralRules: async () => ({ enabled: true }) }));

describe("page metadata", () => {
  it("leaves the image to the page's own file when sharedImage is false, and uses the site card otherwise", () => {
    const own = pageMetadata({ locale: "pt", path: "/blog/x", title: "T", description: "D", sharedImage: false });
    expect(own.openGraph).not.toHaveProperty("images");
    expect(own.twitter).not.toHaveProperty("images");
    const shared = pageMetadata({ locale: "pt", title: "T", description: "D" });
    expect(shared.openGraph?.images).toBeDefined();
    expect(shared.twitter?.images).toBeDefined();
  });
  it("gives every page its own canonical and both languages", () => {
    expect(localizedAlternates("pt", "/docs/invoices")).toEqual({
      canonical: "https://www.corvo.tech/pt/docs/invoices",
      languages: {
        en: "https://www.corvo.tech/en/docs/invoices",
        pt: "https://www.corvo.tech/pt/docs/invoices",
        "x-default": "https://www.corvo.tech/pt/docs/invoices",
      },
    });
  });

  it("builds Open Graph and Twitter cards with the shared image in the page language", () => {
    const meta = pageMetadata({ locale: "pt", path: "/docs", title: "Docs", description: "d" });
    expect(meta.openGraph).toMatchObject({ locale: "pt_BR", url: pageUrl("pt", "/docs"), siteName: "Corvo" });
    expect(JSON.stringify(meta.openGraph?.images)).toContain("/og-corvo-1200x630.png");
    expect(meta.twitter).toMatchObject({ card: "summary_large_image", images: ["/og-corvo-1200x630.png"] });
  });

  it("keeps titles and descriptions within search result limits", () => {
    for (const copy of Object.values(SITE_COPY)) {
      expect(copy.title.length).toBeLessThanOrEqual(60);
      expect(copy.description.length).toBeLessThanOrEqual(160);
    }
  });

  it("says Corvo is open source and names the three invoice types in both languages", () => {
    for (const locale of ["pt", "en"] as const) {
      const { title, description, ogAlt, tagline } = SITE_COPY[locale];
      for (const text of [description, ogAlt, tagline]) expect(text).toMatch(/open source/i);
      for (const text of [title, description, ogAlt, tagline]) {
        for (const type of ["NFS-e", "NF-e", "NFC-e"]) expect(text).toContain(type);
      }
      for (const text of [description, tagline]) {
        expect(text).toContain("AGPL-3.0");
        expect(text).toMatch(/self-host/i);
      }
      expect(description.length).toBeLessThanOrEqual(155);
      // The home metadata uses the copy as written: no tail added, nothing cut.
      expect(fitTitle(title, locale, true)).toBe(title);
      expect(fitDescription(description, locale)).toBe(description);
    }
  });
});

describe("home and brand metadata", () => {
  it.each([
    ["pt", "Corvo: nota fiscal automática (NFS-e, NF-e e NFC-e)"],
    ["en", "Corvo: automatic Brazil invoices (NFS-e, NF-e, NFC-e)"],
  ])("names the brand once in the %s home title, on the page and on social cards", async (locale, title) => {
    const meta = await homeMetadata({ params: Promise.resolve({ locale }) });
    // Absolute: the root layout template ("%s | Corvo") must not repeat the brand.
    expect(meta.title).toEqual({ absolute: title });
    expect(meta.openGraph?.title).toBe(title);
    expect(meta.twitter?.title).toBe(title);
    expect(title.match(/Corvo/g)).toHaveLength(1);
  });

  it("keeps /brand out of search results and of the sitemap, without blocking it in robots.txt", async () => {
    for (const locale of ["pt", "en"]) {
      const meta = await brandMetadata({ params: Promise.resolve({ locale }) });
      expect(meta.robots).toEqual({ index: false, follow: true });
    }
    expect((await sitemap()).some((entry) => entry.url.includes("/brand"))).toBe(false);
    expect(JSON.stringify(robots())).not.toContain("/brand");
  });
});

describe("title and description fit", () => {
  it("gives short titles a product tail and leaves long ones alone", () => {
    expect(fitTitle("Webhooks", "en")).toBe("Webhooks (open source NFS-e, NF-e, NFC-e)");
    // Too long for "open source" within 60 with " | Corvo": the shorter tail is used.
    expect(fitTitle("Status do serviço API", "pt")).toBe("Status do serviço API (NFS-e, NF-e, NFC-e)");
    for (const locale of ["pt", "en"] as const) {
      for (let length = 1; length <= 40; length++) expect(`${fitTitle("x".repeat(length), locale)} | Corvo`.length).toBeLessThanOrEqual(60);
    }
    expect(fitTitle("Referência da API de NFS-e", "pt")).toBe("Referência da API de NFS-e");
  });

  it("keeps descriptions within 160 characters and lengthens very short ones", () => {
    for (const locale of ["pt", "en"] as const) {
      expect(fitDescription("Webhooks.", locale).length).toBeGreaterThanOrEqual(100);
      expect(fitDescription("palavra ".repeat(40), locale).length).toBeLessThanOrEqual(160);
    }
  });

  it("completes short descriptions with open source and the three invoice types", () => {
    for (const locale of ["pt", "en"] as const) {
      for (let length = 1; length <= 160; length++) {
        const text = fitDescription("x".repeat(length), locale);
        expect(text.length).toBeLessThanOrEqual(160);
        // Above this there is no room left for a product sentence.
        if (length > 110) continue;
        expect(text).toMatch(/open source/);
        for (const type of ["NFS-e", "NF-e", "NFC-e"]) expect(text).toContain(type);
      }
    }
  });

  it("gives a page its own canonical", () => {
    const meta = pageMetadata({ locale: "pt", path: "/status", title: "Status do serviço", description: "Estado da API." });
    expect(meta.alternates?.canonical).toBe("https://www.corvo.tech/pt/status");
  });
});

describe("robots and sitemap", () => {
  it("lets crawlers reach the docs and blocks only private screens", () => {
    const rules = robots().rules as { userAgent: string; disallow: string[] }[];
    for (const rule of rules) {
      expect(rule.disallow).toEqual(["/app/", "/login", "/mcp/", "/api/"]);
      expect(rule.disallow).not.toContain("/docs");
    }
  });

  it("allows each AI crawler explicitly and has no Host directive", () => {
    const result = robots();
    expect(result).not.toHaveProperty("host");
    expect(result).toMatchInlineSnapshot(`
      {
        "rules": [
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "*",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "GPTBot",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "OAI-SearchBot",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "ChatGPT-User",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "ClaudeBot",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "Claude-User",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "Claude-SearchBot",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "PerplexityBot",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "Perplexity-User",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "Google-Extended",
          },
          {
            "allow": "/",
            "disallow": [
              "/app/",
              "/login",
              "/mcp/",
              "/api/",
            ],
            "userAgent": "Applebot-Extended",
          },
        ],
        "sitemap": "https://www.corvo.tech/sitemap.xml",
      }
    `);
  });

  it("publishes only https://www.corvo.tech, with no query string", async () => {
    for (const entry of (await sitemap())) {
      expect(entry.url.startsWith("https://www.corvo.tech/")).toBe(true);
      expect(entry.url.includes("://corvo.tech/")).toBe(false);
      expect(entry.url.includes("?")).toBe(false);
    }
    expect(robots().sitemap).toBe("https://www.corvo.tech/sitemap.xml");
  });

  it("lists every page in both languages with hreflang alternates", async () => {
    const entries = (await sitemap());
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain("https://www.corvo.tech/en");
    expect(urls).toContain("https://www.corvo.tech/pt");
    for (const slug of DOC_SLUGS) {
      expect(urls).toContain(`https://www.corvo.tech/en/docs/${slug}`);
      expect(urls).toContain(`https://www.corvo.tech/pt/docs/${slug}`);
    }
    expect(new Set(urls).size).toBe(urls.length);
    expect(entries[0].alternates?.languages).toMatchObject({ en: "https://www.corvo.tech/en", pt: "https://www.corvo.tech/pt", "x-default": "https://www.corvo.tech/pt" });
    for (const entry of entries) {
      const xDefault = entry.alternates?.languages?.["x-default" as keyof typeof entry.alternates.languages];
      expect(xDefault).toMatch(/^https:\/\/www\.corvo\.tech\/pt(\/|$)/);
    }
  });
});

describe("llms-full", () => {
  it("renders documentation pages as Markdown", () => {
    const tree = getDocsTree("en")!;
    const markdown = sectionToMarkdown(tree.pages.invoices, 2);
    expect(markdown).toContain("## Invoices");
    expect(markdown).toContain("### POST /v1/invoices");
    expect(markdown).toContain("| Name | Type | Required | Description |");
  });
});

describe("start page", () => {
  it("is in the sitemap in both languages, and /login stays blocked", async () => {
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain("https://www.corvo.tech/pt/start");
    expect(urls).toContain("https://www.corvo.tech/en/start");
    for (const rule of [robots().rules].flat() as { disallow: string[] }[]) expect(rule.disallow).toContain("/login");
  });
});

describe("sitemap coverage", () => {
  it("lists every public page under app/[locale] with lastModified", async () => {
    const { readdirSync, statSync, existsSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(__dirname, "..", "app", "[locale]");
    const pages = readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory() && existsSync(join(dir, name, "page.tsx")));
    const urls = (await sitemap()).map((entry) => entry.url);
    // /brand is a draft marked noindex, so it stays out on purpose.
    for (const name of pages.filter((name) => name !== "brand")) expect(urls).toContain(`https://www.corvo.tech/pt/${name}`);
    for (const entry of (await sitemap())) expect(entry.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
