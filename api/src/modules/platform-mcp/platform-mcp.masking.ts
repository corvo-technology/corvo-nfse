/** Masking of personal data: what the admin MCP returns goes to an AI provider. */

export function maskEmail(value: string): string {
  const [local, domain] = value.split('@');
  if (!local || !domain) return '***';
  const dot = domain.lastIndexOf('.');
  const suffix = dot > 0 ? domain.slice(dot) : '';
  return `${local[0]}***@${domain[0]}***${suffix}`;
}

/** Initials only, for people and legal names (a MEI legal name may hold a CPF). */
export function maskName(value: string): string {
  const initials = value
    .split(/\s+/)
    .filter((word) => /^\p{L}/u.test(word))
    .slice(0, 3)
    .map((word) => `${word[0]}***`);
  return initials.join(' ') || '***';
}

/** CPF or CNPJ (alphanumeric too): the last two characters only. */
export function maskTaxId(value: string): string {
  const plain = value.replace(/[^0-9A-Za-z]/g, '');
  return plain.length > 2 ? `***${plain.slice(-2)}` : '***';
}

const EMAIL = /[^\s@<>()"',;]+@[^\s@<>()"',;]+\.[^\s@<>()"',;]+/g;
const CNPJ =
  /\b[0-9A-Z]{2}\.?[0-9A-Z]{3}\.?[0-9A-Z]{3}\/?[0-9A-Z]{4}-?\d{2}\b/g;
const LONG_NUMBER = /\+?\d(?:[\s().-]{0,2}\d){7,}/g;

/** E-mails, tax ids and phone-like numbers inside free text written by customers. */
export function redactPersonalData(value: string): string {
  return value
    .replace(EMAIL, '[e-mail]')
    .replace(CNPJ, '[documento]')
    .replace(LONG_NUMBER, '[número]');
}
