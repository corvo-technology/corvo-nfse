import { approximateTaxesLine } from '../fiscal/approximate-taxes-text';
import type { BuildContext, XmlNode } from './context';

/** `infCpl` holds up to 5000 characters. */
const INF_CPL_MAX = 5000;

/**
 * `infAdic`: the free text of the customer and, when the items carry approximate taxes, the line the
 * Lei 12.741/2012 asks for ("Val Aprox Tributos R$ X (Y%) Fonte: IBPT"), which the DANFE and the
 * DANFCE print with it. A text that already has the line is not repeated, and a very long text is
 * shortened so the line always fits.
 */
export function infAdicGroup(ctx: BuildContext): XmlNode | undefined {
  const { additionalInfo, items } = ctx.draft;
  const line = approximateTaxesLine(items);
  if (!line || (additionalInfo && /Val Aprox Tributos/i.test(additionalInfo)))
    return additionalInfo ? { infCpl: additionalInfo } : undefined;
  const room = INF_CPL_MAX - line.length - 1;
  const own = additionalInfo ? additionalInfo.slice(0, room) : '';
  return { infCpl: own ? `${own} ${line}` : line };
}
