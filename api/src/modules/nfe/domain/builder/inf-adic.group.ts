import {
  approximateTaxesLine,
  simplesCreditLine,
} from '../fiscal/approximate-taxes-text';
import type { BuildContext, XmlNode } from './context';

/** `infCpl` holds up to 5000 characters. */
const INF_CPL_MAX = 5000;

/**
 * `infAdic`: the free text of the customer and, when the items carry approximate taxes, the line the
 * Lei 12.741/2012 asks for ("Val Aprox Tributos R$ X (Y%) Fonte: IBPT"), and for CSOSN 101 the
 * sentence of the ICMS credit (CGSN 140/2018, art. 59); the DANFE and the DANFCE print them with it. A text that already has the line is not repeated, and a very long text is
 * shortened so the line always fits.
 */
export function infAdicGroup(ctx: BuildContext): XmlNode | undefined {
  const { additionalInfo, items } = ctx.draft;
  const credit = simplesCreditLine(items);
  const approximate = approximateTaxesLine(items);
  const extras = [
    credit && !/PERMITE O APROVEITAMENTO/i.test(additionalInfo ?? '')
      ? credit
      : null,
    approximate && !/Val Aprox Tributos/i.test(additionalInfo ?? '')
      ? approximate
      : null,
  ].filter((text): text is string => text !== null);
  if (extras.length === 0)
    return additionalInfo ? { infCpl: additionalInfo } : undefined;
  const added = extras.join(' ');
  const room = INF_CPL_MAX - added.length - 1;
  const own = additionalInfo ? additionalInfo.slice(0, room) : '';
  return { infCpl: own ? `${own} ${added}` : added };
}
