import type { DocGroupKey, DocSlug } from "./types";

export const NFE_SLUGS = ["nfe", "nfe-company", "nfe-issue", "nfe-errors", "nfe-events", "nfe-files", "nfce"] as const satisfies readonly DocSlug[];

/** Published docs paths. Split from the content trees so redirects can import it without the page bodies. */
export const DOC_GROUPS: { key: DocGroupKey; slugs: DocSlug[] }[] = [
  { key: "gettingStarted", slugs: ["sdks", "authentication", "workspaces", "errors", "rate-limits"] },
  {
    key: "reference",
    slugs: ["companies", "certificates", "invoices", "imports", "webhooks", "billing"],
  },
  {
    key: "guides",
    slugs: ["async-issuance", "pagination", "receiving-webhooks", "integration-checklist", "payment-integrations", "municipalities", "office", "mcp", "llms"],
  },
  // NF-e (goods): the pages are public; the routes are open to every account (production depends on NFE_PRODUCTION_ENABLED).
  { key: "nfe", slugs: [...NFE_SLUGS] },
];

export const DOC_SLUGS = DOC_GROUPS.flatMap((group) => group.slugs);

export const PUBLISHED_DOC_SLUGS = new Set<string>(DOC_SLUGS);
