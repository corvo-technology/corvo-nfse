import { Decimal } from '@/shared/types/money';
import { centsToString, toCents } from '../../../domain/totals';
import {
  isImportedOrigin,
  type IIbptTable,
} from '../../../domain/fiscal/ibpt.port';
import {
  withCalc,
  withWarning,
  type ProductFiscalContext,
  type ProductFiscalStep,
} from '../../../domain/fiscal/product-fiscal';

/** The part of the value of the item that goes to one tax, rounded half up to the cent. */
const part = (baseCents: number, percent: string): number =>
  toCents(new Decimal(baseCents).dividedBy(100).times(percent).dividedBy(100));

/**
 * Approximate taxes (Lei 12.741/2012) of each item, from the IBPT table of the issuer's UF: federal
 * (national or imported rate, by origin), state and municipal, each rounded to the cent and summed.
 * When the table has no answer the item gets a warning and no `vTotTrib`: a rate is never guessed.
 * A `vTotTrib` the customer sent wins over the table.
 */
export class IbptApproximateTaxesStep implements ProductFiscalStep {
  readonly name = 'ibpt-approximate-taxes';

  constructor(private readonly table: IIbptTable) {}

  async run(initial: ProductFiscalContext): Promise<ProductFiscalContext> {
    let context = initial;
    let expiredWarned = false;
    for (const [index, item] of initial.items.entries()) {
      const override = item.overrides.vTotTrib;
      const found = await this.table.lookup(context.uf, item.ncm);
      if (found.status !== 'found') {
        context = withWarning(context, {
          code:
            found.status === 'unavailable'
              ? 'IBPT_TABLE_UNAVAILABLE'
              : 'IBPT_NCM_NOT_FOUND',
          message:
            found.status === 'unavailable'
              ? `There is no IBPT table for ${context.uf}: the approximate taxes were not calculated`
              : `NCM ${item.ncm} is not in the IBPT table: the approximate taxes were not calculated`,
          nItem: item.nItem,
        });
        context = withCalc(context, index, {
          vTotTrib: override === undefined ? null : centsToString(override),
        });
        continue;
      }
      if (!expiredWarned && found.validTo < context.issueDate) {
        expiredWarned = true;
        context = withWarning(context, {
          code: 'IBPT_TABLE_EXPIRED',
          message: `The IBPT table (version ${found.version}) expired on ${found.validTo}; the rates of the last version were used`,
        });
      }
      const { rates } = found;
      const federal = part(
        item.baseCents,
        isImportedOrigin(item.origin)
          ? rates.importedFederal
          : rates.nationalFederal,
      );
      const state = part(item.baseCents, rates.state);
      const municipal = part(item.baseCents, rates.municipal);
      const total = federal + state + municipal;
      const percent =
        item.baseCents > 0
          ? new Decimal(total).dividedBy(item.baseCents).times(100).toFixed(2)
          : '0.00';
      context = withCalc(context, index, {
        approximateTaxes: {
          federal: centsToString(federal),
          state: centsToString(state),
          municipal: centsToString(municipal),
          total: centsToString(total),
          percent,
          source: 'IBPT',
          version: found.version,
          validTo: found.validTo,
        },
        vTotTrib: centsToString(override ?? total),
      });
    }
    return context;
  }
}
