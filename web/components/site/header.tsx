import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ReferralProgramLink } from "@/components/referrals/program-context";
import { MobileMenu } from "@/components/site/mobile-menu";
import { BUTTON_GREEN, BUTTON_OUTLINE, CONTAINER, LOGIN_HREF, SIGNUP_HREF } from "@/components/site/ui";
import { CorvoWordmark } from "@/components/ui/corvo-logo";
import { REFERRAL_PATH } from "@/lib/referral-pages";
import { cn } from "@/lib/utils";

const LINKS = [
  { key: "sales", path: "/online-sales" },
  { key: "ai", path: "/ai" },
  { key: "developers", path: "/developers" },
  { key: "accountants", path: "/accountants" },
  { key: "pricing", path: "/pricing" },
] as const;

export function SiteHeader() {
  const t = useTranslations("Nav");
  const locale = useLocale();

  const links = (className: string) => (
    <>
      {LINKS.map((link) => (
        <Link key={link.key} href={`/${locale}${link.path}`} className={className}>{t(link.key)}</Link>
      ))}
      <ReferralProgramLink href={`/${locale}${REFERRAL_PATH}`} className={className}>{t("partners")}</ReferralProgramLink>
    </>
  );
  const actions = (
    <>
      <Link href={LOGIN_HREF} className={BUTTON_OUTLINE}>{t("signIn")}</Link>
      <Link href={SIGNUP_HREF} className={BUTTON_GREEN}>{t("startFree")}</Link>
    </>
  );

  return (
    <header className="site-ui sticky top-0 z-50 border-b border-border bg-[rgba(10,10,10,0.9)] px-6 py-3 text-text backdrop-blur-md">
      <div className={cn(CONTAINER, "flex min-h-12 items-center justify-between gap-4")}>
        <Link href={`/${locale}`} aria-label={t("home")}>
          <CorvoWordmark size={18} variant="white" />
        </Link>
        <nav aria-label={t("label")} className="hidden items-center gap-5 lg:flex">
          {links("whitespace-nowrap text-[14px] text-text-2 transition-colors hover:text-text")}
        </nav>
        <div className="hidden items-center gap-3 lg:flex">
          <LocaleSwitcher />
          {actions}
        </div>
        <MobileMenu openLabel={t("open")} closeLabel={t("close")}>
          <nav aria-label={t("label")} className="flex flex-col">
            {links("border-t border-border py-3.5 text-[16px]")}
          </nav>
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <LocaleSwitcher />
            {actions}
          </div>
        </MobileMenu>
      </div>
    </header>
  );
}
