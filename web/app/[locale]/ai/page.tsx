import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AI_FAQ, AI_STEPS, AiPage } from "@/components/ai/ai-page";
import { explainerJsonLd, explainerMetadataInput, type Translate } from "@/components/marketing/explainer-page";
import { JsonLd } from "@/components/seo/json-ld";
import { pageMetadata, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/ai";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "SiteAi" });
  return pageMetadata({ locale, path: PATH, ...explainerMetadataInput(t as unknown as Translate) });
}

export default async function Page({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const t = (await getTranslations({ locale, namespace: "SiteAi" })) as unknown as Translate;
  // The HowTo is the list of steps the page shows first, for Claude Desktop.
  const tr: Translate = (key) => {
    if (key === "steps.title") return t("connect.title");
    const step = /^steps\.items\.(\w+)\./.exec(key);
    return t(step ? `connect.desktop.${step[1]}` : key);
  };
  return (
    <>
      <JsonLd data={explainerJsonLd(tr, { path: PATH, steps: AI_STEPS, faq: AI_FAQ }, locale)} />
      <AiPage />
    </>
  );
}
