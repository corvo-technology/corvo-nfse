import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ReferralTermsContent } from "@/components/referrals/terms-content";
import { CorvoWordmark } from "@/components/ui/corvo-logo";
import { REFERRAL_PATH, REFERRAL_TERMS_PATH } from "@/lib/referral-pages";
import { requireReferralRules } from "@/lib/referral-rules";
import { pageMetadata, seoLocale } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

/** Rendered on each request: a build without the API must never publish a 404. The rules stay in the data cache. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = seoLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "ReferralTerms" });
  return pageMetadata({ locale, path: REFERRAL_TERMS_PATH, title: t("title"), description: t("description") });
}

export default async function ReferralTermsPage({ params }: Props) {
  const locale = seoLocale((await params).locale);
  setRequestLocale(locale);
  const rules = await requireReferralRules();
  if (!rules) notFound();
  const legal = await getTranslations({ locale, namespace: "Legal" });

  return (
    <div className="min-h-screen bg-bg text-text font-sans">
      <nav className="flex items-center justify-between border-b border-border-soft px-6 py-4 md:px-10">
        <Link href={`/${locale}`} aria-label={legal("backToHome")}>
          <CorvoWordmark size={16} variant="green" />
        </Link>
        <Link href={`/${locale}${REFERRAL_PATH}`} className="text-sm text-text-3 transition-colors hover:text-text">{legal("referralProgram")}</Link>
      </nav>
      <main className="mx-auto max-w-[760px] px-6 py-16 md:px-10">
        <ReferralTermsContent rules={rules} />
        <p className="mt-10 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
          <Link href={`/${locale}/terms`} className="text-accent hover:underline">{legal("terms")}</Link>
          <Link href={`/${locale}/privacy`} className="text-accent hover:underline">{legal("privacy")}</Link>
        </p>
      </main>
    </div>
  );
}
