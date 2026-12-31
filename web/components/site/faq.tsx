import Link from "next/link";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown } from "lucide-react";
import { Section, SectionIntro } from "@/components/site/blocks";
import { landingFaq } from "@/lib/landing-faq";
import { NoBreakTerms } from "@/lib/blog/inline";
import type { NfeStatus } from "@/lib/nfe-availability";
import { SITE_URL, seoLocale } from "@/lib/seo";

/** Questions that open one at a time; only the first starts open, every answer is in the HTML. */
export function FaqList({ items }: { items: { key: string; title: string; body: ReactNode }[] }) {
  return (
    <div className="mt-10 border-b border-border">
      {items.map((item, index) => (
        <details key={item.key} open={index === 0} className="group border-t border-border">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-4 [&::-webkit-details-marker]:hidden">
            <h3 className="min-w-0 text-balance text-[18px] font-semibold leading-snug tracking-[-0.01em]"><NoBreakTerms text={item.title} /></h3>
            <ChevronDown aria-hidden className="size-5 shrink-0 text-text-2 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <div className="max-w-[720px] text-pretty pb-6 text-[16px] leading-[1.55] text-text-2">{item.body}</div>
        </details>
      ))}
    </div>
  );
}

/**
 * The home FAQ: the same entries that go into the structured data. Only the first one starts open;
 * every answer is in the HTML either way.
 */
export function FaqSection({ nfe }: { nfe?: NfeStatus }) {
  const t = useTranslations("LandingFaq");
  const locale = seoLocale(useLocale());
  const items = landingFaq(locale, nfe).map((entry) => ({
    key: entry.id,
    title: entry.question,
    body: (
      <>
        <p><NoBreakTerms text={entry.answer} /></p>
        <Link href={entry.url.replace(SITE_URL, "")} className="mt-2 inline-block text-[15px] text-accent underline-offset-4 hover:underline"><NoBreakTerms text={entry.linkLabel} /></Link>
        {entry.extra && (
          <Link href={entry.extra.url.replace(SITE_URL, "")} className="ml-5 mt-2 inline-block text-[15px] text-accent underline-offset-4 hover:underline"><NoBreakTerms text={entry.extra.label} /></Link>
        )}
      </>
    ),
  }));
  return (
    <Section id="faq" labelledBy="site-faq">
      <SectionIntro id="site-faq" title={t("title")} />
      <FaqList items={items} />
    </Section>
  );
}
