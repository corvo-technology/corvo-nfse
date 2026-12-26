import { NextRequest, NextResponse } from "next/server";
import { REFERRAL_CODE_PATTERN, REFERRAL_COOKIE, REFERRAL_LANDING_PATH } from "@/lib/referral-cookie";
import { fetchReferralRules } from "@/lib/referral-rules";

export const dynamic = "force-dynamic";

/** A referral link: remembers the code (the first link wins) and goes to the site. */
export async function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  // A relative Location on this site: nothing in the request can send the visitor elsewhere.
  const response = new NextResponse(null, { status: 302, headers: { Location: REFERRAL_LANDING_PATH, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  if (!REFERRAL_CODE_PATTERN.test(code) || request.cookies.has(REFERRAL_COOKIE)) return response;
  const rules = await fetchReferralRules();
  if (!rules) return response;
  response.cookies.set(REFERRAL_COOKIE, code, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: rules.attributionDays * 24 * 60 * 60,
  });
  return response;
}
