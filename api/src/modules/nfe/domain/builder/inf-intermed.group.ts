import type { BuildContext, XmlNode } from './context';

/**
 * `infIntermed` (NT 2020.006): the marketplace of a sale made on a third-party platform
 * (`indIntermed` 1), right after `pag`. Left out otherwise.
 */
export function infIntermedGroup(ctx: BuildContext): XmlNode | undefined {
  const intermediary = ctx.draft.intermediary;
  if (intermediary?.indIntermed !== 1) return undefined;
  return {
    // Both are present with indIntermed 1 (intermediaryOf, intermediary validator).
    CNPJ: intermediary.cnpj ?? '',
    idCadIntTran: intermediary.idCadIntTran ?? '',
  };
}
