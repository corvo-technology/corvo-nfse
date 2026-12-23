import { useLocale, useTranslations } from "next-intl";
import { Section, SectionIntro } from "@/components/site/blocks";
import { NoBreakTerms } from "@/lib/blog/inline";
import { REPO_URL } from "@/lib/repo";
import { cn } from "@/lib/utils";

/** Fixed numbers of the section, updated by hand. The stars come from GitHub (lib/github-stars.ts). */
const NUMBERS = { testInvoices: 5900, sdkLanguages: 9 } as const;

function Quote({ id, lead }: { id: "agent" | "tester" | "friend"; lead?: boolean }) {
  const t = useTranslations("Home.proof.quotes");
  return (
    <figure className="border-t border-[#3a3a3a] pt-6">
      <blockquote className={cn("text-pretty", lead ? "text-[24px] font-semibold leading-[1.25] tracking-[-0.025em] md:text-[34px]" : "text-[19px] leading-[1.4] md:text-[21px]")}>
        <p><NoBreakTerms text={t(`${id}.text`)} /></p>
      </blockquote>
      <figcaption className="mt-5 text-[15px] leading-[1.5]">
        <span className="block font-semibold text-white">{t(`${id}.author`)}</span>
        <span className="block text-text-2"><NoBreakTerms text={t(`${id}.context`)} /></span>
      </figcaption>
    </figure>
  );
}

export function SocialProof({ stars }: { stars: number }) {
  const t = useTranslations("Home.proof");
  const nf = new Intl.NumberFormat(useLocale() === "pt" ? "pt-BR" : "en-US");
  const numbers = [
    { key: "invoices", value: `+${nf.format(NUMBERS.testInvoices)}` },
    { key: "stars", value: nf.format(stars) },
    { key: "languages", value: nf.format(NUMBERS.sdkLanguages) },
  ] as const;

  return (
    <Section labelledBy="home-proof" className="pt-0">
      <SectionIntro id="home-proof" title={t("title")} />
      <div className="mt-10 grid items-start gap-x-12 gap-y-10 md:grid-cols-2">
        <Quote id="agent" lead />
        <div className="flex flex-col gap-10">
          <Quote id="tester" />
          <Quote id="friend" />
        </div>
      </div>
      <ul className="mt-14 grid grid-cols-2 gap-x-6 gap-y-8 border-t border-[#3a3a3a] pt-8 md:grid-cols-3 md:gap-x-12">
        {numbers.map(({ key, value }) => (
          <li key={key}>
            <p className="text-[34px] font-semibold leading-none tracking-[-0.03em] text-accent tabular-nums md:text-[48px]">{value}</p>
            <p className="mt-2 text-pretty text-[16px] leading-[1.5] text-text-2">{t(key)}</p>
          </li>
        ))}
      </ul>
      <a href={REPO_URL} className="mt-6 inline-flex min-h-11 items-center text-[15px] font-semibold text-accent hover:underline hover:underline-offset-4">
        {t("code")}
      </a>
    </Section>
  );
}
