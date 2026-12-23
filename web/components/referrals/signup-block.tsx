"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { REFERRAL_SIGNUP_HREF } from "@/lib/referral-pages";
import { referrals } from "@/lib/referrals";
import { ReferralLinkCard } from "./link-card";

/**
 * The copy block of the public program page. Who is signed in is only known in the browser: the
 * cached HTML is the same for everyone and shows the signed-out version.
 */
export function ReferralSignupBlock({ termsVersion, termsHref, signupLabel, signupPrompt }: { termsVersion: string; termsHref: string; signupLabel: string; signupPrompt?: string }) {
  const { isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    const controller = new AbortController();
    referrals.summary(controller.signal).then(
      (summary) => { if (!controller.signal.aborted) setCode(summary.code); },
      () => {},
    );
    return () => controller.abort();
  }, [isAuthenticated]);

  const signedOut = !isLoading && !isAuthenticated;
  return (
    <div className="flex flex-col gap-4">
      <ReferralLinkCard
        shortPlaceholder
        code={isAuthenticated ? code : null}
        termsVersion={termsVersion}
        termsHref={termsHref}
        busy={isLoading}
        onSignedOut={signedOut ? () => router.push(REFERRAL_SIGNUP_HREF) : undefined}
      />
      {!isAuthenticated && (
        <div className="flex flex-col gap-2">
          <Link href={REFERRAL_SIGNUP_HREF} className="btn btn-secondary w-full justify-center">{signupLabel}</Link>
          {signupPrompt && <p className="text-[13px] text-text-3">{signupPrompt}</p>}
        </div>
      )}
    </div>
  );
}
