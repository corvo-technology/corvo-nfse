"use client";

import { useEffect, useState } from "react";
import { referrals } from "./referrals";

/** Whether the menu shows "Indique e ganhe": the program is on, or the person has a balance in it. */
export function useReferralMenu(cloud: boolean): boolean {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!cloud) return;
    const controller = new AbortController();
    referrals.summary(controller.signal).then(
      ({ rules, balance }) => {
        if (controller.signal.aborted) return;
        setShow(rules.enabled || balance.availableCents !== 0 || balance.pendingCents > 0 || balance.hasOpenPayout);
      },
      () => {},
    );
    return () => controller.abort();
  }, [cloud]);
  return show;
}
