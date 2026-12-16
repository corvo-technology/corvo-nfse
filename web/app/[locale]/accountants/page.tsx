import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ExplainerPage, explainerMetadataInput, type ExplainerConfig, type Translate } from "@/components/marketing/explainer-page";
import { pageMetadata, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/accountants";

const CONFIG: ExplainerConfig = {
  namespace: "AccountantsPage",
  path: PATH,
  steps: ["mode", "certificate", "batch", "issue"],
  can: ["one", "separate", "batch", "status", "channels"],
  cannot: ["nfeOnly", "off", "check", "grant", "simples"],
  faq: ["proxy", "own", "missing", "enable", "batch", "ai"],
  example: [["p1", "plain"], ["p2", "plain"], ["p3", "plain"], ["p4", "plain"], ["p5", "plain"]],
  links: [
    { id: "office", href: "/docs/office", localized: true },
    { id: "mcp", href: "/docs/mcp", localized: true },
    { id: "llms", href: "/docs/llms", localized: true },
    { id: "ai", href: "/ai", localized: true },
  ],
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: CONFIG.namespace });
  return pageMetadata({ locale, path: PATH, ...explainerMetadataInput(t as unknown as Translate) });
}

export default async function AccountantsPage({ params }: Props) {
  return ExplainerPage({ locale: (await params).locale, config: CONFIG });
}
