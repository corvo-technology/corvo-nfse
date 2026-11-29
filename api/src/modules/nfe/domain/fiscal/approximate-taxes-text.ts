import { Decimal } from '@/shared/types/money';
import type { NfeDraftItem } from '../nfe-draft';
import { centsToString, toCents } from '../totals';

export interface ApproximateTaxesTotals {
  /** Sum of the `vTotTrib` of the items, 2 places. */
  vTotTrib: string;
  /** Over the value of those items, 2 places. */
  percent: string;
  /** Whether at least one of them came from the IBPT table (so the source can be named). */
  fromIbpt: boolean;
}

/** The note-level view of the items' `vTotTrib`; null when no item has one. */
export function approximateTaxesTotals(
  items: readonly Pick<NfeDraftItem, 'calc' | 'amounts'>[],
): ApproximateTaxesTotals | null {
  let total = 0;
  let base = 0;
  let count = 0;
  let fromIbpt = false;
  for (const { calc, amounts } of items) {
    if (!calc || calc.vTotTrib === null) continue;
    total += toCents(calc.vTotTrib);
    base +=
      amounts.vProd +
      amounts.vFrete +
      amounts.vSeg +
      amounts.vOutro -
      amounts.vDesc;
    count += 1;
    if (calc.approximateTaxes) fromIbpt = true;
  }
  if (count === 0) return null;
  return {
    vTotTrib: centsToString(total),
    percent:
      base > 0
        ? new Decimal(total).dividedBy(base).times(100).toFixed(2)
        : '0.00',
    fromIbpt,
  };
}

/** `12345.5` as `12.345,50`. */
const brl = (value: string): string =>
  Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** "Val Aprox Tributos R$ 12,34 (12,34%) Fonte: IBPT", or null when the items have no `vTotTrib`. */
export function approximateTaxesLine(
  items: readonly Pick<NfeDraftItem, 'calc' | 'amounts'>[],
): string | null {
  const totals = approximateTaxesTotals(items);
  if (!totals) return null;
  const line = `Val Aprox Tributos R$ ${brl(totals.vTotTrib)} (${brl(totals.percent)}%)`;
  return totals.fromIbpt ? `${line} Fonte: IBPT` : line;
}

/** `1.2500` as `1,25`: up to 4 places, never fewer than 2. */
const rate = (value: string): string =>
  Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });

/**
 * The sentence the Resolução CGSN 140/2018 (art. 59) requires when a Simples Nacional note gives the
 * ICMS credit (CSOSN 101): the value and the rate, under art. 23 of LC 123/2006. One sentence per
 * rate when the items have different ones; null when no item gives a credit.
 */
export function simplesCreditLine(
  items: readonly Pick<NfeDraftItem, 'calc' | 'tax'>[],
): string | null {
  const byRate = new Map<string, number>();
  for (const { calc, tax } of items) {
    if (tax.csosn !== '101' || !calc?.pCredSN || !calc.vCredICMSSN) continue;
    const cents = toCents(calc.vCredICMSSN);
    if (cents <= 0) continue;
    byRate.set(calc.pCredSN, (byRate.get(calc.pCredSN) ?? 0) + cents);
  }
  if (byRate.size === 0) return null;
  return [...byRate]
    .map(
      ([pCredSN, cents]) =>
        `PERMITE O APROVEITAMENTO DO CRÉDITO DE ICMS NO VALOR DE R$ ${brl(centsToString(cents))}; CORRESPONDENTE À ALÍQUOTA DE ${rate(pCredSN)}%, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR Nº 123, DE 2006`,
    )
    .join('. ');
}
