import { PLANS, planNotes } from "@/lib/plans-catalog";
import { pageUrl } from "@/lib/seo";

/** One Offer per paid plan, from the same catalog the pricing cards use: monthly price and quota. */
export function paidPlanOffers(locale: "pt" | "en") {
  return PLANS.map((plan) => {
    const price = (plan.monthlyCents / 100).toFixed(2);
    return {
      "@type": "Offer",
      name: plan.slug.charAt(0).toUpperCase() + plan.slug.slice(1),
      description:
        locale === "pt" ? `Incluído: ${planNotes(plan, locale)}` : `Included: ${planNotes(plan, locale)}`,
      price,
      priceCurrency: "BRL",
      url: pageUrl(locale),
      priceSpecification: [
        {
          "@type": "UnitPriceSpecification",
          price,
          priceCurrency: "BRL",
          unitText: "MON",
          referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode: "MON" },
        },
      ],
    };
  });
}
