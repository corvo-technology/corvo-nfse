import { buildLlmsTxt, loadImplementationForLlms, loadRoadmapForLlms, markdownResponse } from "@/lib/llms";
import { fetchReferralRules } from "@/lib/referral-rules";

export const dynamic = "force-static";
/** The text depends on NFE_PRODUCTION_ENABLED, read at runtime: look again every minute (as the localized routes do). */
export const revalidate = 60;

/** English index for LLM tools (llmstxt.org). The Portuguese one is at /pt/llms.txt. */
export async function GET() {
  return markdownResponse(buildLlmsTxt("en", await loadRoadmapForLlms("en"), (await fetchReferralRules()) !== null, await loadImplementationForLlms()));
}
