import type { PreSendValidator } from '@/modules/fiscal-core/application/emission-pipeline';
import type { NfeDraft } from '../nfe-draft';

/** Simples Nacional: 102 and 400 without credit, 101 with credit, 500 ICMS charged before by ST. */
const SUPPORTED = ['102', '101', '400', '500'];

export const csosnValidator: PreSendValidator<NfeDraft> = {
  name: 'csosn',
  validate(draft) {
    return draft.items.flatMap((item, index) =>
      SUPPORTED.includes(item.tax.csosn)
        ? []
        : [
            {
              field: `items[${index}].tax.csosn`,
              code: 'CSOSN_NOT_SUPPORTED',
              message: 'Only CSOSN 102, 101, 400 and 500 are supported',
            },
          ],
    );
  },
};
