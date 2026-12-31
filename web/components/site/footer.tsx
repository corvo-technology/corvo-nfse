import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ReferralProgramLink } from "@/components/referrals/program-context";
import { CloudLink } from "@/components/site/cloud-only";
import { CookiePreferencesButton } from "@/components/site/cookie-preferences-button";
import { CONTAINER } from "@/components/site/ui";
import { CorvoWordmark } from "@/components/ui/corvo-logo";
import { NoBreakTerms } from "@/lib/blog/inline";
import { IMPLEMENTATION_PATH } from "@/lib/implementation";
import { REFERRAL_PATH, REFERRAL_TERMS_PATH } from "@/lib/referral-pages";
import { REPO_URL } from "@/lib/repo";
import { cn } from "@/lib/utils";

const LINK = "text-[14px] text-text-2 transition-colors hover:text-text";

export function SiteFooter() {
  const t = useTranslations("Footer");
  const locale = useLocale();

  const link = (path: string, key: string) => (
    <li>
      <Link href={`/${locale}${path}`} className={LINK}><NoBreakTerms text={t(key)} /></Link>
    </li>
  );
  const column = (key: string, children: React.ReactNode) => (
    <div>
      <h2 className="mb-4 text-[14px] font-semibold text-text">{t(key)}</h2>
      <ul className="flex flex-col gap-2.5">{children}</ul>
    </div>
  );

  return (
    <footer className="site-ui border-t border-border bg-bg px-6 py-16 text-text">
      <div className={cn(CONTAINER, "grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.4fr)]")}>
        <div className="flex flex-col items-start gap-4">
          <CorvoWordmark size={18} variant="white" />
          <p className="max-w-[280px] text-pretty text-[15px] leading-[1.55] text-text-2"><NoBreakTerms text={t("tagline")} /></p>
          <p className="text-[13px] text-text-2">{t("brand")} · {t("license")}</p>
        </div>
        <nav aria-label={t("label")} className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4">
          {column("product", <>
            {link("/online-sales", "sales")}
            {link("/ai", "ai")}
            {link("/pricing", "pricing")}
            {link("/integrations", "integrations")}
            {link("/nfs-e", "nfse")}
            {link("/nf-e", "nfe")}
            {link("/nfc-e", "nfce")}
          </>)}
          {column("audience", <>
            {link("/developers", "developers")}
            {link("/docs", "docs")}
            {link("/accountants", "accountants")}
            {/* Cloud only: no empty bullet on a self-hosted install. */}
            <li className="empty:hidden"><CloudLink href={`/${locale}${IMPLEMENTATION_PATH}`} className={LINK}>{t("implementation")}</CloudLink></li>
            <ReferralProgramLinkItem href={`/${locale}${REFERRAL_PATH}`} label={t("partners")} />
          </>)}
          {column("company", <>
            {/* The blog exists in Portuguese only, so the link always goes to /pt/blog. */}
            <li><Link href="/pt/blog" className={LINK}>{t("blog")}</Link></li>
            {link("/roadmap", "roadmap")}
            {link("/status", "status")}
            {link("/security", "security")}
            {link("/about", "about")}
            {link("/faq", "faq")}
            <li><a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={LINK}>{t("github")}</a></li>
          </>)}
          {column("legal", <>
            {link("/terms", "terms")}
            {link("/privacy", "privacy")}
            {link("/dpa", "dpa")}
            {link("/open-source", "agpl")}
            <ReferralProgramLinkItem href={`/${locale}${REFERRAL_TERMS_PATH}`} label={t("referralTerms")} />
            <li className="text-[14px] text-text-2"><CookiePreferencesButton label={t("cookiePreferences")} /></li>
          </>)}
        </nav>
      </div>
    </footer>
  );
}

/** A list item that exists only while the referral program is on: no empty bullet otherwise. */
function ReferralProgramLinkItem({ href, label }: { href: string; label: string }) {
  return (
    <li className="empty:hidden">
      <ReferralProgramLink href={href} className={LINK}>{label}</ReferralProgramLink>
    </li>
  );
}
