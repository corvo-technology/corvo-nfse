import type { TaxRule } from '../tax-rule';

export const RULES_VERSION = '2026.12-r2';

/**
 * Versioned fiscal rules as code.
 *
 * Every value below was checked against the official sources listed in
 * docs/fiscal/rules-verification.md (consulted 2026-10-14):
 * - ibscbs.test-phase: LC 214/2025 arts. 343 (IBS 0,1%), 346 (CBS 0,9%) and
 *   348 § 1º (dispensa de recolhimento) / III, "c" (Simples Nacional excluded).
 *   validUntil 2027-02-28 follows the agreement homologated on 21/12/2026 by
 *   monocratic decision (collection of CBS/IBS starts 01/03/2027; PIS/Cofins go
 *   on until 28/02/2027). The Ato Conjunto RFB/CGIBS nº 30, de 30/12/2026,
 *   confirms in a norm that IBS/CBS incidence and collection move from
 *   01/01/2027 to 01/03/2027:
 *   https://www.cgibs.gov.br/upload/arquivos/202612/31111003-ato-conjunto-rfb-cgibs-30-30-12-261231-110537.pdf
 *   Collection dates are NOT field dates: nfse.ibscbs-information and
 *   simples.ibscbs-effective below keep the Atos Conjuntos calendar;
 * - nfse.ibscbs-information: Ato Conjunto RFB/CGIBS nº 4/2026 art. 1º, III, as
 *   amended by the Ato Conjunto RFB/CGIBS nº 7/2026 (11/11/2026, DOU 13/11):
 *   general rule (alínea "d") 01/10/2026; alínea "h" 01/01/2027; alíneas "a"
 *   to "c" (digital platforms, subitens 1.03, 1.05, 1.09 and 16.01) and, by
 *   the Ato Conjunto RFB/CGIBS nº 27/2026, "e" to "g" (bens imateriais,
 *   condomínio, locações) 01/03/2027. specificCategoriesFrom holds the latest of these dates
 *   (01/03/2027), the one that applies to the categories listed by subitem.
 *   Ato 7 source: https://www.gov.br/nfse/pt-br/noticias/cgnfs-e-informa-ato-conjunto-rfb-cgibs-no-7-2026-atualiza-o-cronograma-de-obrigatoriedade-de-emissao-da-nfs-e-para-ibs-e-cbs
 *   The tolerance date (non-rejection of a NFS-e without IBS/CBS until
 *   31/12/2026) is OFFICIAL, from the CGNFS-e guidance:
 *   https://www.gov.br/nfse/pt-br/noticias/cgnfs-e-orienta-sobre-os-prazos-para%20destaque-de-ibs-cbs-nas-notas-fiscais-de-servico
 *   The committee has not defined any rule for after 31/12/2026;
 *   specificCategoryServiceCodes stays empty because the official act defines
 *   the specific categories by LC 116 subitem numbers and operation nature,
 *   not by 6-digit service codes (see the verification document);
 * - simples.ibscbs-effective: LC 214/2025 Simples annexes (vigência 1º/1/2027)
 *   and Resolução CGSN nº 190/2026. Drives the regular regime option of the
 *   Simples; it is NOT the date of the declaration below;
 * - simples.ibscbs-declaration: Ato Conjunto RFB/CGIBS nº 27, de 22/12/2026,
 *   art. 1º (altera o nº 4/2026): for Simples Nacional without the regular
 *   IBS/CBS regime, the obligation to issue the documents starts on
 *   01/03/2027. Source: https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf
 * - rounding.default: internal computational convention, not legally verified.
 */
export const TAX_RULES: readonly TaxRule[] = [
  {
    ruleKey: 'ibscbs.test-phase',
    validFrom: '2026-01-01',
    validUntil: '2027-02-28',
    legalReference:
      'LC 214/2025 (fase de teste até 28/02/2027, acordo homologado no STF em 21/12/2026)',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
    status: 'in_production',
    parameters: {
      cbsNominalPercent: '0.9',
      ibsNominalPercent: '0.1',
      collectionWaived: true,
      excludesSimplesNacional: true,
    },
  },
  {
    ruleKey: 'nfse.ibscbs-information',
    validFrom: '2026-10-01',
    validUntil: null,
    legalReference:
      'Ato Conjunto RFB/CGIBS nº 4/2026, alterado pelo nº 7/2026; orientação CGNFS-e de 07/08/2026',
    sourceUrl:
      'https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc',
    status: 'published',
    parameters: {
      generalFrom: '2026-10-01',
      specificCategoriesFrom: '2027-03-01',
      sefinToleranceUntil: '2026-12-31',
      specificCategoryServiceCodes: [],
    },
  },
  {
    ruleKey: 'simples.ibscbs-effective',
    validFrom: '2027-01-01',
    validUntil: null,
    legalReference: 'LC 214/2025 e LC 227/2026 (Simples Nacional)',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
    status: 'homologated',
    parameters: { effectiveFrom: '2027-01-01' },
  },
  {
    ruleKey: 'simples.ibscbs-declaration',
    validFrom: '2027-03-01',
    validUntil: null,
    legalReference:
      'Ato Conjunto RFB/CGIBS nº 27/2026, art. 1º (Simples Nacional sem o regime regular de IBS/CBS)',
    sourceUrl:
      'https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf',
    status: 'published',
    parameters: { effectiveFrom: '2027-03-01' },
  },
  {
    ruleKey: 'rounding.default',
    validFrom: '2026-01-01',
    validUntil: null,
    legalReference: 'Convenção interna (pendente de confirmação fiscal)',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
    status: 'published',
    parameters: { mode: 'HALF_UP', places: 2 },
  },
  {
    ruleKey: 'reconciliation.tolerance',
    validFrom: '2026-01-01',
    validUntil: null,
    legalReference: 'Convenção interna (pendente de confirmação fiscal E3)',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm',
    status: 'published',
    parameters: { absolute: '0.01' },
  },
];
