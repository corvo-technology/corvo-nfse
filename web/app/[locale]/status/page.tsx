import { use } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { CorvoWordmark } from "@/components/ui/corvo-logo";
import { pageMetadata, seoLocale } from "@/lib/seo";

const STATUS_COPY = {
  pt: {
    metaTitle: "Status do serviço",
    description:
      "Veja quais são os serviços da Corvo: API, painel, emissão de notas, webhooks e login. Esta página ainda não mostra medições ao vivo.",
    title: "Status",
    lead: "Estes são os serviços da Corvo. Esta página ainda não mostra medições ao vivo.",
    services: "Serviços",
    back: "Voltar para o início",
  },
  en: {
    metaTitle: "Service status",
    description:
      "See which services make up Corvo: API, dashboard, invoice issuing, webhooks and sign-in. This page does not show live measurements yet.",
    title: "Status",
    lead: "These are Corvo's services. This page does not show live measurements yet.",
    services: "Services",
    back: "Back to home",
  },
} as const;

/**
 * Service names only. There is no monitoring source behind this page yet, so it shows
 * no uptime, no live state and no incident history.
 */
export const STATUS_SERVICES = {
  pt: ["API", "Painel", "Emissão de notas", "Webhooks", "Login"],
  en: ["API", "Dashboard", "Invoice issuing", "Webhooks", "Sign-in"],
} as const;

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const { metaTitle, description } = STATUS_COPY[seoLocale(locale)];
  return pageMetadata({ locale, path: "/status", title: metaTitle, description });
}

export default function StatusPage({ params }: { params?: Promise<{ locale: string }> }) {
  const locale = seoLocale(params ? use(params).locale : "pt");
  const copy = STATUS_COPY[locale];
  const home = `/${locale}`;
  return (
    <div className="min-h-screen bg-bg text-text font-sans">
      <nav className="border-b border-border-soft px-10 py-4 flex items-center justify-between">
        <Link href={home}>
          <CorvoWordmark size={16} variant="green" />
        </Link>
        <Link
          href={home}
          className="text-sm text-text-3 hover:text-text transition-colors"
        >
          {copy.back}
        </Link>
      </nav>

      <main className="max-w-[640px] mx-auto px-10 py-16">
        <h1 className="text-[32px] font-semibold tracking-[-0.03em] mb-1">
          {copy.title}
        </h1>
        <p className="text-[15px] text-text-3 mb-10">
          {copy.lead}
        </p>

        {/* Services */}
        <div className="border border-border rounded-xl bg-surface overflow-hidden">
          <div className="px-5 py-3.5 border-b border-border-soft">
            <span className="text-sm font-semibold">{copy.services}</span>
          </div>
          {STATUS_SERVICES[locale].map((name) => (
            <div
              key={name}
              className="flex items-center justify-between px-5 py-3.5 border-b border-[#151515] last:border-b-0"
            >
              <span className="text-[14.5px]">{name}</span>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
