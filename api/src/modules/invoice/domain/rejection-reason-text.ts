import { isFiscalValidationMessagePt } from './fiscal/validation/fiscal-validator';

/**
 * Why a note was rejected, in plain Portuguese for the e-mail to the owner. Our own error codes and
 * the Receita codes that have a known fix get a short text with what to do; any other Receita code
 * keeps the authority's own sentence (already cleaned of internal details by the provider).
 */
/** Rejection code of a note signed with a procurador's certificate that has no procuração for the company. */
export const PROXY_NOT_AUTHORIZED_CODE = 'NFSE_PROXY_NOT_AUTHORIZED';

/** What to do about a missing procuração: it is registered by the company, in the Receita's portal. */
export const PROXY_NOT_AUTHORIZED_HINT =
  'O que fazer: no Portal da Receita (e-CAC), o dono da empresa precisa cadastrar a procuração eletrônica para o titular do certificado, com o serviço de emissão de NFS-e. Depois de cadastrada, emita a nota de novo.';

const FRIENDLY: Record<string, string> = {
  [PROXY_NOT_AUTHORIZED_CODE]: `O certificado do procurador não tem procuração desta empresa para NFS-e. ${PROXY_NOT_AUTHORIZED_HINT}`,
  E0014:
    'Esse número de nota já tinha sido usado no portal do governo. Ajuste o próximo número nas configurações da empresa.',
  DPS_NUMBER_ALREADY_USED:
    'Esse número de nota já tinha sido usado no portal do governo. Ajuste o próximo número nas configurações da empresa.',
  DPS_NUMBERING_NEEDS_CONFIRMATION:
    'Os próximos números de nota já foram usados no governo para este CNPJ. Aumente a numeração nas configurações da empresa.',
  DPS_USED_BY_OTHER_NFSE:
    'O número desta nota já pertence a outra nota no governo. Confira o portal e emita de novo.',
  E0120:
    'O município não aceita a Inscrição Municipal da empresa nesta nota. Tire esse número do cadastro da empresa.',
  E0015:
    'A data da nota está no futuro. Use a data de hoje ou agende a emissão.',
  E0174:
    'O regime especial de tributação não combina com o regime da empresa (MEI ou Simples Nacional). Confira o cadastro da empresa.',
  E0175:
    'O regime especial de tributação não combina com o regime da empresa (MEI ou Simples Nacional). Confira o cadastro da empresa.',
  E0245:
    'O município do endereço do tomador não bate com o cadastro dele na Receita. Corrija o endereço do cliente (no pedido ou no cadastro salvo do cliente: código do município/CEP) e emita de novo.',
  E0314:
    'O código de tributação municipal (cTribMun) do perfil de serviço não está cadastrado para esse município na Receita, nesse ambiente. Confira o código com a prefeitura; no ambiente de teste, o município pode não ter esse código configurado. Se precisar, tire o código municipal do perfil e emita de novo.',
  E0591:
    'O país do resultado (resultCountry) só pode ser informado em cenários de exportação de serviço previstos pela Receita. Tire o campo resultCountry e emita de novo, ou confira o cenário com o contador.',
  SIMPLES_RATE_STALE:
    'A alíquota do Simples Nacional da empresa está desatualizada. Atualize na página da empresa.',
  CERTIFICATE_EXPIRED:
    'O certificado digital da empresa venceu. Envie um novo certificado.',
  CERTIFICATE_NOT_FOUND:
    'A empresa não tem certificado digital válido. Envie o certificado para emitir.',
  FISCAL_CLASSIFICATION_REQUIRED:
    'Falta o código de tributação do serviço. Escolha o serviço certo e emita de novo.',
  CLASSIFICATION_MISSING:
    'Falta o código de tributação do serviço. Escolha o serviço certo e emita de novo.',
  TAX_CALCULATION_UNAVAILABLE:
    'Não conseguimos calcular os impostos desta nota agora. Confira o serviço e o cadastro da empresa e tente de novo.',
  TAX_RATE_NOT_FOUND:
    'Não achamos a alíquota deste serviço. Confira o código do serviço e o cadastro da empresa.',
  FISCAL_PROFILE_MISSING:
    'Falta completar o cadastro fiscal da empresa. Abra a empresa e preencha os dados que faltam.',
  FISCAL_PROFILE_NOT_EFFECTIVE:
    'O cadastro fiscal da empresa ainda não está valendo para esta data. Confira o cadastro da empresa.',
  FISCAL_VALIDATION_FAILED:
    'Algum dado da nota não passou na conferência. Abra a nota e confira cliente e serviço.',
  DPS_SCHEMA_INVALID:
    'Algum dado da nota está num formato que o governo não aceita. Abra a nota e confira cliente e serviço.',
  EMISSION_PROCESSING_FAILED:
    'Não conseguimos concluir a emissão agora, por um problema nosso ou do portal. Tente emitir de novo.',
  DISCARDED_AFTER_REVIEW:
    'A nota não chegou a ser registrada no governo e foi descartada. Emita de novo.',
};

const GENERIC =
  'O governo não aceitou os dados desta nota. Abra a nota para ver o detalhe e corrigir.';
const MAX_LENGTH = 280;

/** A Receita code is a letter E and four digits. */
const isReceitaCode = (code: string): boolean => /^E\d{4}$/.test(code);

/** "Rejeição da Receita [E0999]: texto" -> "texto". */
function authorityText(message: string): string {
  return message.replace(/^Rejeição da Receita \[E\d{4}\]:\s*/, '').trim();
}

/** The fix we know for a Receita code (E0245, E0314...), or null. Same texts as the e-mail. */
export function receitaRejectionHint(code: string): string | null {
  return isReceitaCode(code) ? (FRIENDLY[code] ?? null) : null;
}

/**
 * A code we already know the meaning of (E0014, E0245, our own DPS_*...). Such a code is never a
 * missing procuração, whatever words its text has.
 */
export function isKnownRejectionCode(code: string | null | undefined): boolean {
  const key = (code ?? '').trim().toUpperCase();
  return key !== '' && key !== PROXY_NOT_AUTHORIZED_CODE && key in FRIENDLY;
}

export function friendlyRejectionReason(
  code: string | null | undefined,
  message: string | null | undefined,
): string {
  const key =
    (code ?? '').trim().toUpperCase() ||
    (/\[(E\d{4})\]/.exec(message ?? '')?.[1] ?? '');
  // The fiscal validator already says in Portuguese which field is wrong; that is more useful than the generic text.
  if (
    key === 'FISCAL_VALIDATION_FAILED' &&
    isFiscalValidationMessagePt(message ?? '')
  )
    return message ?? GENERIC;
  const known = FRIENDLY[key];
  if (known) return known;
  const text = authorityText(message ?? '');
  // Only the authority's own Portuguese sentence is shown; our internal English text never is.
  if (isReceitaCode(key) && text)
    return text.length > MAX_LENGTH
      ? `${text.slice(0, MAX_LENGTH - 1)}…`
      : text;
  return GENERIC;
}
