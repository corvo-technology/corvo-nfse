import type { BuildContext, XmlNode } from './context';

/** `transp`: only `modFrete`; the carrier and the volumes are out of phase 1. */
export function transpGroup(ctx: BuildContext): XmlNode {
  return { modFrete: ctx.draft.modFrete };
}
