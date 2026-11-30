"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MailX } from "lucide-react";
import { useTranslations } from "next-intl";
import { auth } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CorvoWordmark } from "@/components/ui/corvo-logo";

type State = "working" | "done" | "failed";

/**
 * Where the "stop receiving the weekly summary" link of the e-mail lands. No login: the signed token
 * in the link says who. It turns the summary off as soon as the page opens and says so.
 */
function UnsubscribeContent() {
  const t = useTranslations("Unsubscribe");
  const router = useRouter();
  const token = useSearchParams().get("token");
  const [state, setState] = useState<State>(token ? "working" : "failed");
  const started = useRef(false);

  const run = useCallback((value: string) => {
    setState("working");
    auth.unsubscribeWeekly(value).then(() => setState("done"), () => setState("failed"));
  }, []);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    run(token);
  }, [token, run]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-bg px-4 py-10 text-text">
      <CorvoWordmark size={18} variant="green" />
      <Card className="flex w-full max-w-[460px] flex-col gap-4 p-6" aria-live="polite">
        <div className="flex items-center gap-2 text-text-2">
          <MailX className="h-4 w-4" aria-hidden />
          <h1 className="text-[15px] font-medium text-text">{t("title")}</h1>
        </div>
        {state === "working" && <p className="text-[13.5px] text-text-3">{t("working")}</p>}
        {state === "done" && (
          <>
            <p className="text-[13.5px] text-text">{t("done")}</p>
            <p className="text-[13px] text-text-3">{t("doneHint")}</p>
          </>
        )}
        {state === "failed" && <p role="alert" className="text-[13.5px] text-text-3">{t("failed")}</p>}
        <div className="flex gap-2">
          {state === "failed" && token && <Button variant="secondary" onClick={() => run(token)}>{t("retry")}</Button>}
          <Button variant={state === "done" ? "accent" : "secondary"} onClick={() => router.push("/app")}>{t("goToApp")}</Button>
        </div>
      </Card>
    </div>
  );
}

export default function UnsubscribePage() {
  return <Suspense><UnsubscribeContent /></Suspense>;
}
