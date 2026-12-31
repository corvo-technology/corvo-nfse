import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface CatalogEntry {
  slug: string;
  /** Quota per month; null when the plan has no limit of notes. */
  allowance: { services: number; products: number } | null;
  basePriceCents: number;
  annualMonthlyCents: number;
}

/**
 * Reads the catalog behind `GET /v1/plans` straight from the API's PricingService source,
 * so the site test fails if a price or quota diverges from billing.
 */
export function readPricingCatalog(): CatalogEntry[] {
  const source = readFileSync(join(__dirname, "..", "..", "..", "api", "src", "modules", "plans", "application", "pricing.service.ts"), "utf8");
  const entries = [...source.matchAll(/(\w+): \{\s*basePriceCents: (\d+),\s*annualMonthlyCents: (\d+),[\s\S]*?allowance: (null|\{ services: (\d+), products: (\d+) \}),/g)];
  return entries.map(([, slug, base, annual, allowance, services, products]) => ({
    slug,
    allowance: allowance === "null" ? null : { services: Number(services), products: Number(products) },
    basePriceCents: Number(base),
    annualMonthlyCents: Number(annual),
  }));
}
