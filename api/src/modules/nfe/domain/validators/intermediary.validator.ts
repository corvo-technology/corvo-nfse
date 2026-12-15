import type { PreSendValidator } from '@/modules/fiscal-core/application/emission-pipeline';
import { isValidCnpj } from '@/shared/fiscal/cnpj';
import type { NfeIntermediary } from '../nfe-document';
import { NON_PRESENTIAL_IND_PRES, type NfeDraft } from '../nfe-draft';

type ValidationIssue = { field: string; code: string; message: string };

/**
 * NT 2020.006: a non-presential sale (`indPres` 2, 3, 4 or 9) says whether it went through an
 * intermediary; a marketplace sale (`indIntermed` 1) names the platform with a valid CNPJ and the
 * seller's id there. A presential sale (1 or 5) has no intermediary.
 */
export const intermediaryValidator: PreSendValidator<NfeDraft> = {
  name: 'intermediary',
  validate(draft) {
    if (draft.model !== 55) return [];
    const nonPresential = (
      NON_PRESENTIAL_IND_PRES as readonly number[]
    ).includes(draft.indPres);
    const intermediary = draft.intermediary;
    if (!nonPresential)
      return intermediary
        ? [
            {
              field: 'intermediary',
              code: 'NFE_INTERMEDIARY_INVALID',
              message:
                'An intermediary (marketplace) only goes on a non-presential sale: use indPres 2 (internet), 3, 4 or 9',
            },
          ]
        : [];
    if (!intermediary)
      return [
        {
          field: 'indPres',
          code: 'NFE_INTERMEDIARY_INVALID',
          message: 'A non-presential sale needs indIntermed',
        },
      ];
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
