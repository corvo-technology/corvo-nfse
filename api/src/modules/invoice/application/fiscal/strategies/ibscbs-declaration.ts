import type { FiscalError } from '@/modules/invoice/domain/fiscal/fiscal-error';
import type { TaxTransitionPolicy } from '@/modules/invoice/domain/fiscal/policies/tax-transition.policy';
import { err, ok, type Result } from '@/modules/invoice/domain/fiscal/result';

/**
 * Declaração informativa do grupo IBSCBS para o Simples Nacional e o MEI.
 *
 * Ato Conjunto RFB/CGIBS nº 27, de 22/12/2026, art. 1º (altera o nº 4/2026):
 * para os optantes pelo Simples Nacional não optantes pelo regime regular da
 * CBS e do IBS, a obrigatoriedade de emissão dos documentos começa em
 * 01/03/2027 (regra `simples.ibscbs-declaration`):
 * https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf
 * O IBS/CBS do Simples é recolhido no DAS: a DPS só declara o enquadramento
 * (CST, cClassTrib, cIndOp) e a Sefin gera os valores (`gTribSN`) na NFS-e,
 * então a Corvo não calcula nem envia valores.
 *
 * Chave de configuração (FISCAL_SIMPLES_IBSCBS_DECLARATION), padrão `off`:
 * - `off`: nada muda; o Simples e o MEI emitem sem o grupo IBSCBS.
 * - `simples`: Simples ME/EPP declara o grupo a partir de 01/03/2027.
 * - `simples-mei`: o MEI também declara, na mesma data, por escolha de quem
 *   opera. Não é obrigação: a Resolução CGSN nº 140/2018, art. 106, § 1º,
 *   inciso V (Resolução CGSN nº 190/2026), dispensa o MEI de destacar os
 *   valores. O item 15.4 do FAQ da NFS-e diverge; a norma prevalece sobre o
 *   FAQ. Na NF-e, o MEI (CRT 4) não informa o grupo IBSCBS (NT 2026.005 v1.01,
 *   item 2.3); este modo trata só da NFS-e.
 */
export type SimplesIbsCbsDeclarationMode = 'off' | 'simples' | 'simples-mei';

export const SIMPLES_IBSCBS_DECLARATION_MODE =
  'SIMPLES_IBSCBS_DECLARATION_MODE';

export const IBSCBS_DECLARATION_REASON =
  'IBS/CBS recolhidos no DAS; a DPS declara o grupo IBSCBS (CST/cClassTrib) sem valores e a Sefin gera o destaque (Ato Conjunto RFB/CGIBS nº 27/2026, obrigatório a partir de 01/03/2027)';

/** Se a competência já está na obrigatoriedade da declaração (Ato Conjunto 27). */
export function ibsCbsDeclarationInForce(
  policy: TaxTransitionPolicy,
  competenceDate: string,
): Result<boolean, FiscalError> {
  const rule = policy.select('simples.ibscbs-declaration', competenceDate);
  if (!rule.ok) return err(rule.error);
  return ok(competenceDate >= rule.value.parameters.effectiveFrom);
}
