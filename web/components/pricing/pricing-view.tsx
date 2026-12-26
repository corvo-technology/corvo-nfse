import Link from "next/link";
import { NextIntlClientProvider, useLocale, useMessages, useTranslations } from "next-intl";
import { NotesCalculator } from "@/components/pricing/notes-calculator";
import { GreenCta, PaperSection, Rows, Section, SectionIntro } from "@/components/site/blocks";
import { Columns } from "@/components/site/columns";
import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { PlansSection } from "@/components/site/plans";
import { TabStateProvider } from "@/components/site/tabs";
import { NoBreakTerms } from "@/lib/blog/inline";
import { pricingParams, type PricingFaqId } from "@/lib/pricing-page";
import { seoLocale } from "@/lib/seo";

export interface PricingFaqItem {
  id: PricingFaqId;
  question: string;
  answer: string;
}

export function PricingView({ faq }: { faq: PricingFaqItem[] }) {
  const t = useTranslations("SitePricing");
  const locale = useLocale();
  const values = pricingParams(seoLocale(locale));
  const { calculator } = useMessages().SitePricing as { calculator: Record<string, string> };

  return (
    <div className="site-ui min-h-screen bg-bg font-sans text-text">
      <SiteHeader />
      <main>
        <TabStateProvider>
          <NextIntlClientProvider locale={locale} messages={{ SitePricing: { calculator } }}>
            <NotesCalculator />
          </NextIntlClientProvider>
          <PlansSection
            title={t("plans.title")}
            headingId="planos"
            lead={t("plans.lead")}
            footer={<Link href={`/${locale}/docs`} className="self-start font-semibold text-accent underline-offset-4 hover:underline">{t("plans.docs")}</Link>}
          />
        </TabStateProvider>

        <PaperSection id="extras" labelledBy="pricing-extras">
          <h2 id="pricing-extras" className="sr-only">{t("extras.title")}</h2>
          <Columns tone="paper" cols={3} items={(["free", "avulso", "test"] as const).map((key) => ({ key, title: t(`extras.${key}.title`, values), body: t(`extras.${key}.body`, values) }))} />
        </PaperSection>

        <Section id="faq" labelledBy="pricing-faq">
          <SectionIntro id="pricing-faq" title={t("faq.title")} />
          <Rows className="mt-10" items={faq.map((item) => ({ key: item.id, title: item.question, body: <p><NoBreakTerms text={item.answer} /></p> }))} />
        </Section>

        <GreenCta title={t("closing.title")} lead={t("closing.lead")} cta={t("closing.button")} />
      </main>
      <SiteFooter />
    </div>
  );
}
