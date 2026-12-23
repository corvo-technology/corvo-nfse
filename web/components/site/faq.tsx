import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Rows, Section, SectionIntro } from "@/components/site/blocks";
import { landingFaq } from "@/lib/landing-faq";
import { SITE_URL, seoLocale } from "@/lib/seo";

/** The home FAQ, every answer visible: the same entries that go into the structured data. */
export function FaqSection() {
  const t = useTranslations("LandingFaq");
  const locale = seoLocale(useLocale());
  const items = landingFaq(locale).map((entry) => ({
    key: entry.id,
    title: entry.question,
    body: (
      <>
        <p>{entry.answer}</p>
        <Link href={entry.url.replace(SITE_URL, "")} className="mt-2 inline-block text-[15px] text-accent underline-offset-4 hover:underline">{entry.linkLabel}</Link>
        {entry.extra && (
          <Link href={entry.extra.url.replace(SITE_URL, "")} className="ml-5 mt-2 inline-block text-[15px] text-accent underline-offset-4 hover:underline">{entry.extra.label}</Link>
        )}
      </>
    ),
  }));
  return (
    <Section id="faq" labelledBy="site-faq">
      <SectionIntro id="site-faq" title={t("title")} />
      <Rows items={items} className="mt-10" />
    </Section>
  );
}
