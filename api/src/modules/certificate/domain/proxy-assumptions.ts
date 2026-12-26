import type { Company } from '@/modules/company/domain/company';
import type { CertificateHolder } from './certificate';
import { CertificateInvalidError } from './errors';
import type { CertificateUse } from './resolved-certificate';

/**
 * Every guess about how the government treats a procuração certificate that is not yet confirmed
 * lives in this file and nowhere else. Confirming (or correcting) a guess is an edit here only.
 */

/** Uses a procuração certificate can never have: the SEFAZ has no concept of NFS-e procuração. */
export const PROXY_FORBIDDEN_USES: readonly CertificateUse[] = [
  'nfe',
  'nfce',
  'nfe.cadastro',
];

/** Guess: the event author is the certificate holder itself (e-CPF -> cpf, e-CNPJ -> the holder's cnpj). */
export function proxyEventAuthor(
  holder: CertificateHolder,
): { cpf: string } | { cnpj: string } {
  if (!holder.taxId || holder.kind === 'unknown')
    throw new CertificateInvalidError('proxy certificate has no CPF or CNPJ');
  return holder.kind === 'cpf' ? { cpf: holder.taxId } : { cnpj: holder.taxId };
}

/** Guess: the portal is queried with the CNPJ of the company the office acts for. */
export function proxyPortalQueryCnpj(company: Company): string {
  return company.taxId;
}

export interface ProxyRefusalInput {
  certificateSource: 'own' | 'proxy';
  httpStatus?: number;
  /** True only when the answer was a parsed Sefin fiscal response (not a WAF/proxy/gateway page). */
  sefinResponse?: boolean;
  errors?: ReadonlyArray<{ codigo?: string; descricao?: string }>;
}

/**
 * GUESS (unconfirmed): the words the Sefin uses when the procuração is missing. "autoriza" is NOT
 * here on purpose: it matches "autorizada", "não autorizado", "autorização" and would turn ordinary
 * rejections (a duplicated DPS number, for one) into "no procuração". Add a phrase only when the
 * Sefin's own wording for a missing procuração is seen.
 */
const REFUSAL_WORDS =
  /procura(ção|cao|dor|ções|coes)|sem\s+(v[ií]nculo|representa[cç][aã]o)|n[aã]o\s+(possui|tem)\s+(v[ií]nculo|representa[cç][aã]o)/i;

/**
 * Guess: the Sefin refuses a missing procuração with 401/403 or with an E-code whose text mentions
 * the procuração (see REFUSAL_WORDS). A 401/403 only counts when it is a real Sefin answer: a WAF block or a
 * transient gateway failure must NEVER read as "no procuração", since that would reject the note
 * and refund the credit for a problem that will go away on its own.
 */
export function isProxyAuthorizationRefusal(input: ProxyRefusalInput): boolean {
  if (input.certificateSource !== 'proxy') return false;
  const byCode = (input.errors ?? []).some(
    (e) =>
      /^E\d+/i.test(e.codigo ?? '') && REFUSAL_WORDS.test(e.descricao ?? ''),
  );
  if (byCode) return true;
  return (
    input.sefinResponse === true &&
    (input.httpStatus === 401 || input.httpStatus === 403)
  );
}
