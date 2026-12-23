import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS } from "@/lib/plans-catalog";
import { paidPlanOffers } from "@/lib/pricing-jsonld";
import { SITE_URL, pageUrl, type SeoLocale } from "@/lib/seo";
import { breadcrumbList, type Crumb } from "@/lib/structured-data";

/** Path of the public pricing page, without the locale. */
export const PRICING_PATH = "/pricing";

/** The questions of the pricing page, in order. Their texts live in the `SitePricing.faq.items` messages. */
export const PRICING_FAQ_IDS = ["counts", "limit", "accumulate", "pay", "cancel", "cost"] as const;
export type PricingFaqId = (typeof PRICING_FAQ_IDS)[number];

/** "R$ 1.234,56". Same format in both locales: prices are always in BRL. Server-safe copy of the one in the plan picker. */
export function brl(cents: number): string {
  const [int, dec] = (cents / 100).toFixed(2).split(".");
  return `R$ ${int.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${dec}`;
}

/** Values the pricing page messages need, all read from the plan catalog (never typed in the copy). */
export function pricingParams(locale: SeoLocale) {
  const nf = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");
  const monthly = PLANS.map((plan) => plan.monthlyCents);
  const notes = PLANS.map((plan) => plan.credits);
  return {
    from: brl(Math.min(...monthly)),
    to: brl(Math.max(...monthly)),
    minNotes: nf.format(Math.min(...notes)),
    maxNotes: nf.format(Math.max(...notes)),
    unit: brl(AVULSO_UNIT_CENTS),
    price: brl(AVULSO_UNIT_CENTS),
    min: String(AVULSO_MIN_UNITS),
  };
}

interface PricingJsonLdInput {
  locale: SeoLocale;
  description: string;
  crumbs: Crumb[];
  faq: { question: string; answer: string }[];
  freeOfferName: string;
}

/** SoftwareApplication with one Offer per plan (same prices as the cards), FAQPage and BreadcrumbList in one @graph. */
export function pricingJsonLd({ locale, description, crumbs, faq, freeOfferName }: PricingJsonLdInput): Record<string, unknown> {
  const url = pageUrl(locale, PRICING_PATH);
  const { "@context": _context, ...breadcrumbs } = breadcrumbList(crumbs);
  void _context;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        "@id": `${url}#software`,
        name: "Corvo",
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web",
        description,
        url,
        inLanguage: locale === "pt" ? "pt-BR" : "en",
        provider: { "@id": `${SITE_URL}/#organization` },
        offers: [
          { "@type": "Offer", name: freeOfferName, price: "0", priceCurrency: "BRL", url },
          ...paidPlanOffers(locale).map((offer) => ({ ...offer, url })),
        ],
      },
      {
        "@type": "FAQPage",
        "@id": `${url}#faq`,
        mainEntity: faq.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
        })),
      },
      { ...breadcrumbs, "@id": `${url}#breadcrumb` },
    ],
  };
}
