import { Decimal } from '@/shared/types/money';
import { centsToString, toCents } from '../../../domain/totals';
import {
  withCalc,
  withIssue,
  type ProductFiscalContext,
  type ProductFiscalStep,
} from '../../../domain/fiscal/product-fiscal';
import type { Icms500Info } from '../../../domain/nfe-item';

const ICMS_500_REQUIRED = ['vBCSTRet', 'pST', 'vICMSSTRet'] as const;

/**
 * ICMS of the Simples Nacional by CSOSN:
 * - 101 (with credit): `vCredICMSSN` is the value of the operation of the item times `pCredSN`, the
 *   rate of the item or else the one of the company; without any rate the note is refused.
 * - 500 (ICMS charged before by substitution): informational, only what the customer sent goes on;
 *   the layout wants `vBCSTRet`, `pST` and `vICMSSTRet` together.
 * - 102 and 400: nothing to fill.
 */
export class IcmsSnStep implements ProductFiscalStep {
  readonly name = 'icms-sn';

  run(initial: ProductFiscalContext): Promise<ProductFiscalContext> {
    return Promise.resolve(this.apply(initial));
  }

  private apply(initial: ProductFiscalContext): ProductFiscalContext {
    let context = initial;
    for (const [index, item] of initial.items.entries()) {
      if (item.csosn === '101') {
        const rate = item.overrides.pCredSN ?? context.companyPCredSN;
        if (rate === null || rate === undefined) {
          context = withIssue(context, {
            field: `items[${index}].tax.pCredSN`,
            code: 'PCRED_SN_REQUIRED',
            message:
              'CSOSN 101 needs the credit rate (pCredSN): set it in the NF-e settings of the company or send it in the item',
          });
          continue;
        }
        const pCredSN = new Decimal(rate).toFixed(4);
        const credit =
          item.overrides.vCredICMSSN ??
          toCents(
            new Decimal(item.baseCents)
              .dividedBy(100)
              .times(pCredSN)
              .dividedBy(100),
          );
        context = withCalc(context, index, {
          pCredSN,
          vCredICMSSN: centsToString(credit),
        });
      } else if (item.csosn === '500') {
        const sent = item.overrides.icms500;
        if (!sent) continue;
        const missing = ICMS_500_REQUIRED.filter(
          (key) => sent[key] === undefined,
        );
        if (missing.length === ICMS_500_REQUIRED.length) continue;
        if (missing.length > 0) {
          context = withIssue(context, {
            field: `items[${index}].tax.${missing[0]}`,
            code: 'ICMS_500_INCOMPLETE',
            message: `CSOSN 500: send vBCSTRet, pST and vICMSSTRet together (missing ${missing.join(', ')})`,
          });
          continue;
        }
        context = withCalc(context, index, {
          icms500: sent as Icms500Info,
        });
      }
    }
    return context;
  }
}
