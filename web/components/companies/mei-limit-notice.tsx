"use client";
import { useTranslations } from "next-intl";
import { meiWarnings, type MeiWarning } from "@/lib/mei-limit";

/**
 * Tells a MEI that the note it is about to issue passes the yearly limit. It only informs: the emission is never blocked.
 * Takes the warnings of the answer as they came and shows just the MEI ones (the others are rendered elsewhere).
 */
export function MeiLimitNotice({
  warnings,
  className = "",
}: {
  warnings: readonly (MeiWarning | string)[] | null | undefined;
  className?: string;
}) {
  const t = useTranslations("MeiLimit.notice");
  const found = meiWarnings(warnings);
  if (found.length === 0) return null;
  // Past the tolerance is the stronger notice: it is the only one shown.
  const strong = found.find(
    (warning) => warning.code === "MEI_LIMIT_TOLERANCE_EXCEEDED",
  );
  const shown = strong ?? found[0];
  return (
    <div
      role="note"
      data-testid="mei-limit-notice"
      data-code={shown.code}
      className={`banner ${strong ? "banner-danger" : "banner-warn"} flex flex-col gap-1 ${className}`}
    >
      <p className="font-medium">
        {t(strong ? "toleranceTitle" : "exceededTitle")}
      </p>
      {shown.message && <p>{shown.message}</p>}
      <p className="text-[12.5px] text-text-3">
        {t(strong ? "toleranceHint" : "exceededHint")}
      </p>
    </div>
  );
}
