import type { PreSendValidator } from '@/modules/fiscal-core/application/emission-pipeline';
import type { NfeDraft } from '../nfe-draft';

/** Simples Nacional: 102 and 400 without credit, 101 with credit, 500 ICMS charged before by ST. */
const SUPPORTED = ['102', '101', '400', '500'];

/**
 * MEI (CRT 4), NT 2024.001 rules 782_N12a-80 (NF-e) and 782_N12a-81 (NFC-e): the SEFAZ only takes
 * CSOSN 102, 300, 400 and 900 on a NF-e and 102 and 300 on a NFC-e, and refuses any other with
 * rejection 782 ("CSOSN inválido para emitente MEI"). Of the CSOSN supported above, that leaves 102
 * and 400 on a NF-e and 102 on a NFC-e; 300 and 900 stay CSOSN_NOT_SUPPORTED until the XML builds them.
 */
const MEI_CSOSN: Record<NfeDraft['model'], readonly string[]> = {
  55: ['102', '400'],
  65: ['102'],
};

/**
 * The issue of one item's CSOSN, or null when it can go: shared by the pre-send validator and the
 * tax preview (`POST /v1/invoices/calculate`), so both refuse the same CSOSN.
 */
export function csosnIssue(
  csosn: string,
  field: string,
  issuer: { crt: number | null; model: NfeDraft['model'] },
): { field: string; code: string; message: string } | null {
  if (!SUPPORTED.includes(csosn))
    return {
      field,
      code: 'CSOSN_NOT_SUPPORTED',
      message: 'Only CSOSN 102, 101, 400 and 500 are supported',
    };
  const mei = issuer.crt === 4 ? MEI_CSOSN[issuer.model] : null;
  if (mei && !mei.includes(csosn))
    return {
      field,
      code: 'CSOSN_INVALID_FOR_MEI',
      message: `A MEI (CRT 4) issues this document only with CSOSN ${mei.join(' or ')}; the SEFAZ refuses CSOSN ${csosn} (rejection 782)`,
    };
  return null;
}

export const csosnValidator: PreSendValidator<NfeDraft> = {
  name: 'csosn',
  validate(draft) {
    return draft.items.flatMap((item, index) => {
      const issue = csosnIssue(item.tax.csosn, `items[${index}].tax.csosn`, {
        crt: draft.issuer.crt,
        model: draft.model,
      });
      return issue ? [issue] : [];
    });
  },
};
