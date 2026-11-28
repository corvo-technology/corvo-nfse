import { Decimal } from '@/shared/types/money';
import { toCents } from '../../../domain/totals';
import type {
  ProductFiscalContext,
  ProductFiscalStep,
} from '../../../domain/fiscal/product-fiscal';

/** Last step: the totals of the note, as the sum of the items already rounded to the cent. */
export class ProductTotalsStep implements ProductFiscalStep {
  readonly name = 'product-totals';

  run(context: ProductFiscalContext): Promise<ProductFiscalContext> {
    return Promise.resolve(this.apply(context));
  }

  private apply(context: ProductFiscalContext): ProductFiscalContext {
    let vTotTrib = 0;
    let withTrib = 0;
    let base = 0;
    let credit = 0;
    context.calc.forEach((calc, index) => {
      if (calc.vTotTrib !== null) {
        vTotTrib += toCents(calc.vTotTrib);
        base += context.items[index].baseCents;
        withTrib += 1;
      }
      if (calc.vCredICMSSN !== null) credit += toCents(calc.vCredICMSSN);
    });
    return {
      ...context,
      totals: {
        vTotTrib: withTrib > 0 ? vTotTrib : null,
        vTotTribPercent:
          withTrib > 0
            ? base > 0
              ? new Decimal(vTotTrib).dividedBy(base).times(100).toFixed(2)
              : '0.00'
            : null,
        vCredICMSSN: credit,
        ibsCbs: null,
      },
    };
  }
}
