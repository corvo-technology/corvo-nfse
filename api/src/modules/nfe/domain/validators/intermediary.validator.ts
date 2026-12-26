import type { PreSendValidator } from '@/modules/fiscal-core/application/emission-pipeline';
import { isValidCnpj } from '@/shared/fiscal/cnpj';
import type { NfeIntermediary } from '../nfe-document';
import {
  INTERMEDIARY_IND_PRES,
  NON_PRESENTIAL_IND_PRES,
  type NfeDraft,
} from '../nfe-draft';

type ValidationIssue = { field: string; code: string; message: string };

/**
 * NT 2020.006: a non-presential sale (`indPres` 2, 3, 4 or 9) says whether it went through an
 * intermediary (rule B25c-10); a marketplace sale (`indIntermed` 1) names the platform with a valid CNPJ
 * and the seller's id there (YB01-10, YB02-10). An intermediary only goes with `indPres` 1, 2, 3, 4 or 9
 * (B25c-20): a presential sale may have one, a sale in person outside the store (5) may not.
 */
export const intermediaryValidator: PreSendValidator<NfeDraft> = {
  name: 'intermediary',
  validate(draft) {
    if (draft.model !== 55) return [];
    const intermediary = draft.intermediary;
    if (
      intermediary?.indIntermed === 1 &&
      !(INTERMEDIARY_IND_PRES as readonly number[]).includes(draft.indPres)
    )
      return [
        {
          field: 'intermediary',
          code: 'NFE_INTERMEDIARY_INVALID',
          message:
            'An intermediary (marketplace) does not go with indPres 5 (in person outside the store): use 1, 2, 3, 4 or 9 (rule B25c-20, rejection 435)',
        },
      ];
    const nonPresential = (
      NON_PRESENTIAL_IND_PRES as readonly number[]
    ).includes(draft.indPres);
    if (!intermediary)
      return nonPresential
        ? [
            {
              field: 'indPres',
              code: 'NFE_INTERMEDIARY_INVALID',
              message: 'A non-presential sale needs indIntermed',
            },
          ]
        : [];
    return platformIssues(intermediary);
  },
};

/** A marketplace sale (`indIntermed` 1) names the platform: a valid CNPJ and the seller's id there. */
function platformIssues(intermediary: NfeIntermediary): ValidationIssue[] {
  if (intermediary.indIntermed === 0) return [];
  const issues: ValidationIssue[] = [];
  if (!intermediary.cnpj || !isValidCnpj(intermediary.cnpj))
    issues.push({
      field: 'intermediary.cnpj',
      code: 'NFE_INTERMEDIARY_INVALID',
      message: 'The CNPJ of the intermediary (platform) is not valid',
    });
  const id = intermediary.idCadIntTran ?? '';
  if (id.length < 2 || id.length > 60)
    issues.push({
      field: 'intermediary.id',
      code: 'NFE_INTERMEDIARY_INVALID',
      message:
        'The id of the seller on the platform (idCadIntTran) needs 2 to 60 characters',
    });
  return issues;
}
