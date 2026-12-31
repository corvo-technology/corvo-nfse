import { notFound } from "next/navigation";
import { buildLlmsTxt, loadImplementationForLlms, loadRoadmapForLlms, markdownResponse } from "@/lib/llms";
import { fetchReferralRules } from "@/lib/referral-rules";
import { fetchMunicipalities } from "@/lib/nfse-municipalities-server";
import { isSeoLocale } from "@/lib/seo";

export const dynamic = "force-static";
export const dynamicParams = false;
/** The FAQ in it depends on NFE_PRODUCTION_ENABLED, read at runtime: look again every minute. */
export const revalidate = 60;

export function generateStaticParams() {
  return [{ locale: "en" }, { locale: "pt" }];
}

/** /pt/llms.txt and /en/llms.txt, generated from the docs registry. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isSeoLocale(locale)) notFound();
  return markdownResponse(buildLlmsTxt(locale, await loadRoadmapForLlms(locale), (await fetchReferralRules()) !== null, await loadImplementationForLlms(), await fetchMunicipalities()));
}
