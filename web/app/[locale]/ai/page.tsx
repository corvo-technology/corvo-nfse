import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ExplainerPage, explainerMetadataInput, type ExplainerConfig, type Translate } from "@/components/marketing/explainer-page";
import { pageMetadata, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

const PATH = "/ai";

const CONFIG: ExplainerConfig = {
  namespace: "AiPage",
  path: PATH,
  steps: ["connect", "approve", "ask", "confirm"],
  can: ["issue", "consult", "setup", "batch", "credits", "manage"],
  cannot: ["pay", "decide", "scope", "clients", "mei"],
  faq: ["possible", "chatgpt", "alone", "password", "price", "code"],
  example: [["u1", "user"], ["t1", "tool"], ["a1", "assistant"], ["u2", "user"], ["t2", "tool"], ["a2", "assistant"]],
  links: [
    { id: "mcp", href: "/docs/mcp", localized: true },
    { id: "llms", href: "/docs/llms", localized: true },
    // The blog exists in Portuguese only.
    { id: "blog", href: "/pt/blog/emitir-nota-fiscal-com-claude", localized: false },
    { id: "accountants", href: "/accountants", localized: true },
  ],
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: CONFIG.namespace });
  return pageMetadata({ locale, path: PATH, ...explainerMetadataInput(t as unknown as Translate) });
}

export default async function AiPage({ params }: Props) {
  return ExplainerPage({ locale: (await params).locale, config: CONFIG });
}
