import { buildLlmsFull, markdownResponse } from "@/lib/llms";

export const dynamic = "force-static";
/** The text depends on NFE_PRODUCTION_ENABLED, read at runtime: look again every minute (as the localized routes do). */
export const revalidate = 60;

/** The whole English documentation in one Markdown file, for LLM tools. */
export function GET() {
  return markdownResponse(buildLlmsFull("en"));
}
