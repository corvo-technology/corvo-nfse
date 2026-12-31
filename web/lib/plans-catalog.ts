/** Plan catalog, mirroring the backend PricingService (`GET /v1/plans`). Server-safe: no "use client". */

export type PlanSlug = "solo" | "equipe" | "empresa" | "escala";
export type BillingCycle = "monthly" | "annual";

/** The cycles in the order the site shows them: yearly comes first and opens selected. */
export const PLAN_CYCLES = ["annual", "monthly"] as const satisfies readonly BillingCycle[];

export interface PlanQuota {
  /** Service notes (NFS-e) included every month. */
  services: number;
  /** NF-e and NFC-e (cupons) included every month, together. */
  products: number;
}

export interface PlanTier {
  slug: PlanSlug;
  /** null = no limit of notes of any type. */
  quota: PlanQuota | null;
  /** Full monthly price, in cents. */
  monthlyCents: number;
  /** Price per month when paying the year at once (30% off), in cents. */
  annualMonthlyCents: number;
}

export const PLANS: PlanTier[] = [
  { slug: "solo", quota: { services: 100, products: 500 }, monthlyCents: 5990, annualMonthlyCents: 4190 },
  { slug: "equipe", quota: { services: 250, products: 2000 }, monthlyCents: 11990, annualMonthlyCents: 8390 },
  { slug: "empresa", quota: { services: 1200, products: 4000 }, monthlyCents: 23990, annualMonthlyCents: 16790 },
  { slug: "escala", quota: null, monthlyCents: 39990, annualMonthlyCents: 27990 },
];

/** "100 notas de serviço e 500 NF-e ou cupons por mês", for running text. */
export function planNotes(plan: PlanTier, locale: string): string {
  const pt = locale === "pt";
  if (!plan.quota) return pt ? "notas ilimitadas" : "unlimited invoices";
  const nf = new Intl.NumberFormat(pt ? "pt-BR" : "en-US");
  const services = nf.format(plan.quota.services);
  const products = nf.format(plan.quota.products);
  return pt ? `${services} notas de serviço e ${products} NF-e ou cupons por mês` : `${services} service invoices and ${products} NF-e or receipts a month`;
}

/** What paying the year at once saves over twelve monthly payments. */
export const yearlySavingsCents = (plan: PlanTier): number => (plan.monthlyCents - plan.annualMonthlyCents) * 12;

/** One-off notes: R$ 0,99 each, at least 3 per purchase. */
export const AVULSO_UNIT_CENTS = 99;
export const AVULSO_MIN_UNITS = 3;
/** One avulsa pays one service note, or this many NF-e/NFC-e. */
export const PRODUCT_NOTES_PER_AVULSO = 10;
export const MAX_CALCULATOR_NOTES = 1_000_000;

/** Price per month in the chosen cycle. */
export const perMonthCents = (plan: PlanTier, cycle: BillingCycle): number =>
  cycle === "annual" ? plan.annualMonthlyCents : plan.monthlyCents;

/** What the customer pays at once: the month, or twelve of them. */
export const chargeTotalCents = (plan: PlanTier, cycle: BillingCycle): number =>
  cycle === "annual" ? plan.annualMonthlyCents * 12 : plan.monthlyCents;

export interface NotesOption {
  /** null = no plan, avulso notes only. */
  planSlug: PlanSlug | null;
  avulsoUnits: number;
  totalCents: number;
}

/** Cheapest way to cover a month of service and product notes. Mirrors PricingService.recommendForNotes. */
export function recommendForNotes(services: number, cycle: BillingCycle, products = 0): { option: NotesOption; alternatives: NotesOption[] } | null {
  const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= MAX_CALCULATOR_NOTES;
  if (!valid(services) || !valid(products) || services + products < 1) return null;
  // Avulso notes are sold in lots of at least AVULSO_MIN_UNITS.
  const buyable = (units: number) => (units === 0 ? 0 : Math.max(AVULSO_MIN_UNITS, units));
  const avulsoFor = (extraServices: number, extraProducts: number) => buyable(Math.max(0, extraServices) + Math.ceil(Math.max(0, extraProducts) / PRODUCT_NOTES_PER_AVULSO));
  const onlyAvulso = avulsoFor(services, products);
  const options: NotesOption[] = [
    { planSlug: null, avulsoUnits: onlyAvulso, totalCents: onlyAvulso * AVULSO_UNIT_CENTS },
    ...PLANS.map((plan) => {
      const avulsoUnits = plan.quota ? avulsoFor(services - plan.quota.services, products - plan.quota.products) : 0;
      return { planSlug: plan.slug, avulsoUnits, totalCents: perMonthCents(plan, cycle) + avulsoUnits * AVULSO_UNIT_CENTS };
    }),
  ].sort((a, b) => a.totalCents - b.totalCents);
  return { option: options[0], alternatives: options.slice(1, 4) };
}
