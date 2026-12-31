import { Logger } from '@nestjs/common';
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

/** The operator alert of one kind and UF is not repeated for this long, so a busy day does not flood the log. */
const ALERT_EVERY_MS = 10 * 60_000;

/** The part of the value of the item that goes to one tax, rounded half up to the cent. */
const part = (baseCents: number, percent: string): number =>
  toCents(new Decimal(baseCents).dividedBy(100).times(percent).dividedBy(100));

/**
 * Approximate taxes (Lei 12.741/2012) of each item, from the IBPT table of the issuer's UF: federal
 * (national or imported rate, by origin), state and municipal, each rounded to the cent and summed.
 * When the table has no answer the item gets a warning and no `vTotTrib`: a rate is never guessed.
 * A `vTotTrib` the customer sent wins over the table.
 *
 * Besides the warnings returned to the customer, an operator alert is logged (one aggregated `warn`
 * per run, at most once per kind and UF every 10 minutes) when the source gave nothing or an expired
 * rate. It carries only the UF, the counts and the table version: no credentials, no CNPJ.
 */
export class IbptApproximateTaxesStep implements ProductFiscalStep {
  readonly name = 'ibpt-approximate-taxes';
  private readonly lastAlert = new Map<string, number>();

  constructor(
    private readonly table: IIbptTable,
    private readonly logger: Pick<Logger, 'warn'> = new Logger(
      IbptApproximateTaxesStep.name,
    ),
  ) {}

  private alert(kind: string, uf: string, message: string): void {
    const key = `${kind}:${uf}`;
    const now = Date.now();
    const last = this.lastAlert.get(key);
    if (last !== undefined && now - last < ALERT_EVERY_MS) return;
    this.lastAlert.set(key, now);
    this.logger.warn(message);
  }

  async run(initial: ProductFiscalContext): Promise<ProductFiscalContext> {
    let context = initial;
    let expiredWarned = false;
    let missing = 0;
    let expiredItems = 0;
    let expiredInfo = '';
    for (const [index, item] of initial.items.entries()) {
      const override = item.overrides.vTotTrib;
      const found = await this.table.lookup(context.uf, item.ncm);
      if (found.status !== 'found') {
        missing += 1;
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
      if (found.validTo < context.issueDate) {
        expiredItems += 1;
        expiredInfo = `version ${found.version}, expired on ${found.validTo}`;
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
    if (missing > 0)
      this.alert(
        'missing',
        context.uf,
        `IBPT gave no rate for ${missing} of ${initial.items.length} items (UF ${context.uf}): the note goes out without approximate taxes there. Check IBPT_API_TOKEN, IBPT_CNPJ and the IBPT API availability`,
      );
    if (expiredItems > 0)
      this.alert(
        'expired',
        context.uf,
        `IBPT rate expired for ${expiredItems} of ${initial.items.length} items (UF ${context.uf}, ${expiredInfo}): the last rate was used with IBPT_TABLE_EXPIRED. The daily refresh or the API is not renewing it`,
      );
    return context;
  }
}
