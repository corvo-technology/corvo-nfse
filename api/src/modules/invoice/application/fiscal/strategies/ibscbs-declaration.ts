/**
 * Declaração informativa do grupo IBSCBS para o Simples Nacional e o MEI.
 *
 * Ato Conjunto RFB/CGIBS nº 4/2026, art. 1º, § 1º, com a redação do nº 7/2026:
 * para optantes pelo Simples Nacional a obrigatoriedade de emitir o documento
 * com IBS/CBS começa em 01/01/2027 nas hipóteses das alíneas "d" a "h" do
 * inciso III (serviços da LC 116 em geral, bens imateriais, condomínio,
 * locação e demais serviços) e em 01/03/2027 nas demais. O IBS/CBS do Simples
 * é recolhido no DAS: a DPS só declara o enquadramento (CST, cClassTrib,
 * cIndOp) e a Sefin gera os valores (`gTribSN`) na NFS-e, então a Corvo não
 * calcula nem envia valores.
 *
 * Chave de configuração (FISCAL_SIMPLES_IBSCBS_DECLARATION), padrão `off`:
 * - `off`: nada muda; o Simples e o MEI emitem sem o grupo IBSCBS.
 * - `simples`: Simples ME/EPP declara o grupo a partir de 01/01/2027.
 * - `simples-mei`: o MEI também declara, por escolha de quem opera. Não é
 *   obrigação: a Resolução CGSN nº 140/2018, art. 106, § 1º, inciso V
 *   (Resolução CGSN nº 190/2026), dispensa o MEI de destacar os valores. O item
 *   15.4 do FAQ da NFS-e diverge; a norma prevalece sobre o FAQ.
 *
 * A CONFIRMAR: fontes secundárias dizem que o Ato Conjunto nº 27/2026 adiou o
 * Simples sem opção pelo regime regular para 01/03/2027. A data do código
 * (`simples.ibscbs-effective`) não muda sem o texto oficial.
 */
export type SimplesIbsCbsDeclarationMode = 'off' | 'simples' | 'simples-mei';

export const SIMPLES_IBSCBS_DECLARATION_MODE =
  'SIMPLES_IBSCBS_DECLARATION_MODE';

export const IBSCBS_DECLARATION_REASON =
  'IBS/CBS recolhidos no DAS; a DPS declara o grupo IBSCBS (CST/cClassTrib) sem valores e a Sefin gera o destaque (Ato Conjunto RFB/CGIBS nº 7/2026, alíneas "d" a "h")';
