import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { nfeStatusFromEnv, type NfeStatus } from "@/lib/nfe-availability";
import { SITE_URL, pageUrl, type SeoLocale } from "@/lib/seo";

export const SALES_PATH = "/online-sales";

const SALES_FAQ_IDS = ["need", "goods", "old", "missing"] as const;
const MESSAGES = { en, pt } as const;

export interface SalesFaqEntry {
  id: (typeof SALES_FAQ_IDS)[number];
  question: string;
  answer: string;
}

/** The FAQ of the online sales page, read by the visible list and by the structured data. */
export function salesFaq(locale: SeoLocale, nfe: NfeStatus = nfeStatusFromEnv()): SalesFaqEntry[] {
  const copy = MESSAGES[locale].SiteSales.faq.items;
  return SALES_FAQ_IDS.map((id) => {
    const text = copy[id] as { q: string; a: string; aTest?: string };
    return { id, question: text.q, answer: nfe === "test" && text.aTest ? `${text.a} ${text.aTest}` : text.a };
  });
}

export function salesFaqJsonLd(locale: SeoLocale, nfe?: NfeStatus): Record<string, unknown> {
  const url = pageUrl(locale, SALES_PATH);
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${url}#faq`,
    url,
    inLanguage: locale === "pt" ? "pt-BR" : "en",
    isPartOf: { "@id": `${SITE_URL}/#website` },
    publisher: { "@id": `${SITE_URL}/#organization` },
    mainEntity: salesFaq(locale, nfe).map((entry) => ({ "@type": "Question", name: entry.question, acceptedAnswer: { "@type": "Answer", text: entry.answer } })),
  };
}
