import { getTranslations } from "next-intl/server";
import { LegalDocument, legalMetadata } from "@/components/legal/legal-document";
import { REFERRAL_TERMS_PATH } from "@/lib/referral-pages";
import { fetchReferralRules } from "@/lib/referral-rules";

type Props = { params: Promise<{ locale: string }> };

export const revalidate = 60;

export async function generateMetadata({ params }: Props) {
  const { locale } = await params;
  return legalMetadata(locale, "Terms");
}

export default async function TermsPage({ params }: Props) {
  const { locale } = await params;
  const [rules, legal] = await Promise.all([fetchReferralRules(), getTranslations({ locale, namespace: "Legal" })]);
  return (
    <LegalDocument
      locale={locale}
      namespace="Terms"
      related={rules ? { href: `/${locale}${REFERRAL_TERMS_PATH}`, label: legal("referralTerms") } : undefined}
    />
  );
}
