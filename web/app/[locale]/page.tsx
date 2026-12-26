import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { HomePage } from "@/components/home/home-page";
import { JsonLd } from "@/components/seo/json-ld";
import { fetchGithubStars } from "@/lib/github-stars";
import { faqPageJsonLd } from "@/lib/landing-faq";
import { fetchNfeStatus } from "@/lib/nfe-availability";
import { paidPlanOffers } from "@/lib/pricing-jsonld";
import { SITE_COPY, SITE_URL, pageMetadata, pageUrl, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

/** The FAQ answer about NF-e and NFC-e depends on NFE_PRODUCTION_ENABLED and on the API answering, read at runtime: look again every minute. */
export const revalidate = 60;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const copy = SITE_COPY[locale];
  return pageMetadata({
    locale,
    title: copy.title,
    absoluteTitle: true,
    description: copy.description,
    keywords: copy.keywords,
  });
}

export default async function Page({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const copy = SITE_COPY[locale];
  const [nfe, stars] = await Promise.all([fetchNfeStatus(), fetchGithubStars()]);

  const software = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "@id": `${SITE_URL}/#software`,
    name: "Corvo",
    applicationCategory: "DeveloperApplication",
    applicationSubCategory: "NFS-e, NF-e, NFC-e API",
    operatingSystem: "Web",
    description: copy.tagline,
    url: pageUrl(locale),
    inLanguage: locale === "pt" ? "pt-BR" : "en",
    provider: { "@id": `${SITE_URL}/#organization` },
    featureList:
      locale === "pt"
        ? [
            "Emissão de NFS-e pelo padrão nacional",
            "Emissão de NF-e (modelo 55) e NFC-e (modelo 65)",
            "MEI e Simples Nacional",
            "Cálculo de tributos da NFS-e antes de emitir",
            "Várias empresas na mesma conta",
            "Webhooks e envio de XML e PDF por e-mail",
            "Agentes de IA via MCP",
            "Código aberto (AGPL-3.0), com opção self-hosted",
          ]
        : [
            "NFS-e issuance on the national standard",
            "NF-e (model 55) and NFC-e (model 65) issuance",
            "MEI and Simples Nacional",
            "NFS-e tax calculation before issuing",
            "Multiple companies in one account",
            "Webhooks and XML/PDF delivery by email",
            "AI agents through MCP",
            "Open source (AGPL-3.0), self-hostable",
          ],
    offers: [
      {
        "@type": "Offer",
        name: locale === "pt" ? "5 notas grátis" : "5 invoices free",
        price: "0",
        priceCurrency: "BRL",
        url: pageUrl(locale),
      },
      ...paidPlanOffers(locale),
    ],
  };

  return (
    <>
      <JsonLd data={software} />
      <JsonLd data={faqPageJsonLd(locale, nfe)} />
      <HomePage nfe={nfe} stars={stars} />
    </>
  );
}
