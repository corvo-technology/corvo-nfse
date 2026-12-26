export type MeiLimitStatus = "ok" | "near" | "exceeded" | "tolerance_exceeded";

/** The MEI annual limit of a company, as the API answers it (money in reais). */
export type MeiLimit =
  | { applicable: false; year: number }
  | {
      applicable: true;
      year: number;
      limit: number;
      toleranceLimit: number;
      proportional: boolean;
      openingDate: string | null;
      revenue: { total: number; corvo: number; portal: number; manual: number };
      remaining: number;
      percentUsed: number;
      status: MeiLimitStatus;
      note?: string;
    };

export type MeiLimitApplicable = Extract<MeiLimit, { applicable: true }>;

export const MEI_LIMIT_CODES = [
  "MEI_LIMIT_EXCEEDED",
  "MEI_LIMIT_TOLERANCE_EXCEEDED",
] as const;
export type MeiLimitCode = (typeof MEI_LIMIT_CODES)[number];

export interface MeiWarning {
  code: string;
  message: string;
}

/** The warnings of an answer (`{code, message}` or plain text) that talk about the MEI limit. */
export function meiWarnings(
  warnings:
    | readonly (MeiWarning | string | { code?: string; message?: string })[]
    | null
    | undefined,
): { code: MeiLimitCode; message: string }[] {
  return (warnings ?? []).flatMap((warning) => {
    if (
      typeof warning === "string" ||
      !warning.code ||
      !(MEI_LIMIT_CODES as readonly string[]).includes(warning.code)
    )
      return [];
    return [
      { code: warning.code as MeiLimitCode, message: warning.message ?? "" },
    ];
  });
}

export const isMeiWarningCode = (code: string | undefined) =>
  Boolean(code) &&
  (MEI_LIMIT_CODES as readonly string[]).includes(code as string);

/** The bar never goes below 0 or above 100, even when the limit is passed. */
export const barPercent = (percentUsed: number): number =>
  Number.isFinite(percentUsed) ? Math.min(100, Math.max(0, percentUsed)) : 0;

export type MeiTone = "ok" | "warn" | "danger";
export const STATUS_TONE: Record<MeiLimitStatus, MeiTone> = {
  ok: "ok",
  near: "warn",
  exceeded: "warn",
  tolerance_exceeded: "danger",
};
