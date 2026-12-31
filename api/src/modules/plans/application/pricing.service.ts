import { Injectable } from '@nestjs/common';
import { PlanSlug, PaidPlanSlug, BillingCycle } from '../domain/plan';
import {
  AVULSO_MIN_UNITS,
  AVULSO_UNIT_CENTS,
  PRODUCT_NOTES_PER_AVULSO,
} from '@/modules/credits/domain/avulso';
import { NO_NOTE_LIMIT } from '@/modules/billing/domain/billing-policy';

export interface PriceQuote {
  slug: PlanSlug;
  name: string;
  /** Service notes (NFS-e) per month; 999999 when unlimited. */
  monthlyAllowance: number;
  /** NF-e and NFC-e per month, together; null when unlimited. */
  productNoteAllowance: number | null;
  unlimited: boolean;
  /** Full monthly price. */
  basePriceCents: number;
  /** Price per month in the chosen cycle (annual is discounted). */
  monthlyEquivalentCents: number;
  /** What the customer pays at once for the chosen cycle. */
  chargeTotalCents: number;
  currency: 'BRL';
}

type PricingEntry = {
  basePriceCents: number;
  annualMonthlyCents: number;
  name: string;
  /** null = unlimited, of every type. */
  allowance: { services: number; products: number } | null;
  maxCompanies: number;
  support: 'community' | 'email' | 'priority';
};

export interface NotesOption {
  /** null = no plan, avulso notes only. */
  planSlug: PaidPlanSlug | null;
  avulsoUnits: number;
  /** Cost per month in the chosen cycle. */
  totalCents: number;
}

export const MAX_RECOMMEND_NOTES = 1_000_000;

export const PAID_PLAN_SLUGS: PaidPlanSlug[] = [
  'solo',
  'equipe',
  'empresa',
  'escala',
];

@Injectable()
export class PricingService {
  private readonly PRICING: Record<PaidPlanSlug, PricingEntry> = {
    solo: {
      basePriceCents: 5990,
      annualMonthlyCents: 4190,
      name: 'Solo',
      allowance: { services: 100, products: 500 },
      maxCompanies: 999999,
      support: 'email',
    },
    equipe: {
      basePriceCents: 11990,
      annualMonthlyCents: 8390,
      name: 'Equipe',
      allowance: { services: 250, products: 2000 },
      maxCompanies: 999999,
      support: 'email',
    },
    empresa: {
      basePriceCents: 23990,
      annualMonthlyCents: 16790,
      name: 'Empresa',
      allowance: { services: 1200, products: 4000 },
      maxCompanies: 999999,
      support: 'priority',
    },
    escala: {
      basePriceCents: 39990,
      annualMonthlyCents: 27990,
      name: 'Escala',
      allowance: null,
      maxCompanies: 999999,
      support: 'priority',
    },
  };

  /** True for the four sellable plans; false for the no-plan placeholder and retired slugs. */
  isPaidPlan(slug: string): slug is PaidPlanSlug {
    return (PAID_PLAN_SLUGS as string[]).includes(slug);
  }

  /** Monthly price of a plan, or 0 when it is not sellable (no plan, or a retired plan). */
  monthlyPriceCents(slug: string): number {
    return this.isPaidPlan(slug) ? this.PRICING[slug].basePriceCents : 0;
  }

  calculateQuote(planSlug: PlanSlug, cycle: BillingCycle): PriceQuote {
    const entry = (this.PRICING as Record<string, PricingEntry | undefined>)[
      planSlug
    ];
    if (!entry) throw new Error(`Unknown plan: ${planSlug}`);
    if (cycle !== 'monthly' && cycle !== 'annual')
      throw new Error(`Unsupported billing cycle: ${String(cycle)}`);
    const monthlyEquivalent =
      cycle === 'annual' ? entry.annualMonthlyCents : entry.basePriceCents;
    return {
      slug: planSlug,
      name: entry.name,
      monthlyAllowance: entry.allowance?.services ?? NO_NOTE_LIMIT,
      productNoteAllowance: entry.allowance?.products ?? null,
      unlimited: entry.allowance === null,
      basePriceCents: entry.basePriceCents,
      monthlyEquivalentCents: monthlyEquivalent,
      chargeTotalCents:
        cycle === 'annual' ? monthlyEquivalent * 12 : monthlyEquivalent,
      currency: 'BRL',
    };
  }

  /**
   * Cheapest way to cover a month of service notes and product notes (NF-e and NFC-e): a plan, a
   * plan plus avulso notes, or avulso only. One avulso is one service note or ten product notes.
   */
  recommendForNotes(
    servicesPerMonth: number,
    cycle: BillingCycle,
    productsPerMonth = 0,
  ): { option: NotesOption; alternatives: NotesOption[] } {
    const counts = [servicesPerMonth, productsPerMonth];
    if (
      counts.some(
        (n) => !Number.isInteger(n) || n < 0 || n > MAX_RECOMMEND_NOTES,
      ) ||
      servicesPerMonth + productsPerMonth < 1
    )
      throw new Error(
        `notes and products must be whole numbers from 0 to ${MAX_RECOMMEND_NOTES}, not both 0`,
      );
    // Avulso notes are sold in lots of at least AVULSO_MIN_UNITS.
    const buyable = (units: number) =>
      units === 0 ? 0 : Math.max(AVULSO_MIN_UNITS, units);
    const avulsoFor = (services: number, products: number) =>
      buyable(
        Math.max(0, services) +
          Math.ceil(Math.max(0, products) / PRODUCT_NOTES_PER_AVULSO),
      );
    const onlyAvulso = avulsoFor(servicesPerMonth, productsPerMonth);
    const options: NotesOption[] = [
      {
        planSlug: null,
        avulsoUnits: onlyAvulso,
        totalCents: onlyAvulso * AVULSO_UNIT_CENTS,
      },
      ...PAID_PLAN_SLUGS.map((slug) => {
        const quote = this.calculateQuote(slug, cycle);
        const avulsoUnits = quote.unlimited
          ? 0
          : avulsoFor(
              servicesPerMonth - quote.monthlyAllowance,
              productsPerMonth - (quote.productNoteAllowance ?? 0),
            );
        return {
          planSlug: slug,
          avulsoUnits,
          totalCents:
            quote.monthlyEquivalentCents + avulsoUnits * AVULSO_UNIT_CENTS,
        };
      }),
    ].sort((a, b) => a.totalCents - b.totalCents);
    return { option: options[0], alternatives: options.slice(1, 4) };
  }

  listAllQuotes(cycle: BillingCycle): PriceQuote[] {
    return PAID_PLAN_SLUGS.map((slug) => this.calculateQuote(slug, cycle));
  }
}
