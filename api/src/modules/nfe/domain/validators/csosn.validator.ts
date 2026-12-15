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

export const csosnValidator: PreSendValidator<NfeDraft> = {
  name: 'csosn',
  validate(draft) {
    const mei = draft.issuer.crt === 4 ? MEI_CSOSN[draft.model] : null;
    return draft.items.flatMap((item, index) => {
      const field = `items[${index}].tax.csosn`;
      if (!SUPPORTED.includes(item.tax.csosn))
        return [
          {
            field,
            code: 'CSOSN_NOT_SUPPORTED',
            message: 'Only CSOSN 102, 101, 400 and 500 are supported',
          },
        ];
      if (mei && !mei.includes(item.tax.csosn))
        return [
          {
            field,
            code: 'CSOSN_INVALID_FOR_MEI',
            message: `A MEI (CRT 4) issues this document only with CSOSN ${mei.join(' or ')}; the SEFAZ refuses CSOSN ${item.tax.csosn} (rejection 782)`,
          },
        ];
      return [];
    });
  },
};
