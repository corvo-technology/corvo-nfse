"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { MailX } from "lucide-react";
import { useTranslations } from "next-intl";
import { auth } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CorvoWordmark } from "@/components/ui/corvo-logo";

type State = "ask" | "working" | "done" | "resubscribed" | "failed";

/**
 * Where the "stop receiving the weekly summary" link of the e-mail lands. No login: the signed token
 * in the link says who. Opening the page changes nothing (mail scanners open links, some run
 * scripts); only the person pressing the button does. The mail apps' own one-click button
 * (List-Unsubscribe-Post) is a POST and is safe from scanners.
 */
function UnsubscribeContent() {
  const t = useTranslations("Unsubscribe");
  const router = useRouter();
  const token = useSearchParams().get("token");
  const [state, setState] = useState<State>(token ? "ask" : "failed");
  // What the last attempt was, so "try again" repeats the right one.
  const [last, setLast] = useState<"off" | "on">("off");

  const change = (turnOff: boolean) => {
    if (!token) return;
    setLast(turnOff ? "off" : "on");
    setState("working");
    const call = turnOff ? auth.unsubscribeWeekly(token) : auth.resubscribeWeekly(token);
    call.then(() => setState(turnOff ? "done" : "resubscribed"), () => setState("failed"));
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-bg px-4 py-10 text-text">
      <CorvoWordmark size={18} variant="green" />
      <Card className="flex w-full max-w-[460px] flex-col gap-4 p-6" aria-live="polite">
        <div className="flex items-center gap-2 text-text-2">
          <MailX className="h-4 w-4" aria-hidden />
          <h1 className="text-[15px] font-medium text-text">{t("title")}</h1>
        </div>
        {state === "ask" && <p className="text-[13.5px] text-text-3">{t("ask")}</p>}
        {state === "working" && <p className="text-[13.5px] text-text-3">{t("working")}</p>}
        {state === "done" && (
          <>
            <p className="text-[13.5px] text-text">{t("done")}</p>
            <p className="text-[13px] text-text-3">{t("doneHint")}</p>
          </>
        )}
        {state === "resubscribed" && <p className="text-[13.5px] text-text">{t("resubscribed")}</p>}
        {state === "failed" && <p role="alert" className="text-[13.5px] text-text-3">{t("failed")}</p>}
        <div className="flex flex-wrap gap-2">
          {state === "ask" && <Button variant="accent" onClick={() => change(true)}>{t("confirm")}</Button>}
          {state === "done" && <Button variant="secondary" onClick={() => change(false)}>{t("undo")}</Button>}
          {state === "failed" && token && <Button variant="secondary" onClick={() => change(last === "off")}>{t("retry")}</Button>}
          <Button variant={state === "resubscribed" ? "accent" : "secondary"} onClick={() => router.push("/app")}>{t("goToApp")}</Button>
        </div>
      </Card>
    </div>
  );
}

export default function UnsubscribePage() {
  return <Suspense><UnsubscribeContent /></Suspense>;
}
