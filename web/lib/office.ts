import { cleanTaxId, isValidCnpj } from "@/lib/masks";
import type { OfficeCertificate } from "@/lib/api";

/** The most CNPJs the API takes in one batch call. */
export const BATCH_LIMIT = 100;

export interface BatchLine {
  /** 1-based line of the pasted text. */
  line: number;
  /** CNPJ as typed, for showing back. */
  raw: string;
  /** CNPJ without punctuation. */
  cnpj: string;
  /** Simples Nacional rate typed after a `;`, as the API wants it ("6.54"). */
  aliquota?: string;
  /** Sent to the API only when `ok`; the others are explained before sending. */
  problem: "invalid" | "rate" | "duplicate" | null;
}

/** One CNPJ per line, optionally followed by `;` and the Simples Nacional rate ("11.222.333/0001-81;6,54"). Blank lines are ignored. */
export function parseBatchLines(text: string): BatchLine[] {
  const seen = new Set<string>();
  const lines: BatchLine[] = [];
  text.split(/\r?\n/).forEach((value, index) => {
    const [head = "", rate = ""] = value.split(";");
    const raw = head.trim();
    if (!raw) return;
    const cnpj = cleanTaxId(raw);
    const rateText = rate.trim().replace(",", ".");
    const rateOk = /^\d{1,2}(\.\d{1,4})?$/.test(rateText);
    const aliquota = rateOk ? rateText : undefined;
    let problem: BatchLine["problem"] = null;
    if (!isValidCnpj(cnpj)) problem = "invalid";
    else if (rateText && !rateOk) problem = "rate";
    else if (seen.has(cnpj)) problem = "duplicate";
    if (!problem) seen.add(cnpj);
    lines.push({ line: index + 1, raw, cnpj, aliquota, problem });
  });
  return lines;
}

/** The office certificate a company issues with, if the id is one of them. */
export function officeCertificateOf(certificateId: string | null | undefined, office: readonly OfficeCertificate[]): OfficeCertificate | undefined {
  return certificateId ? office.find((certificate) => certificate.id === certificateId) : undefined;
}

/** Days from `now` to the end of the certificate; negative once expired. */
export function daysLeft(validUntil: string, now: number): number {
  return Math.ceil((new Date(validUntil).getTime() - now) / 86400000);
}
