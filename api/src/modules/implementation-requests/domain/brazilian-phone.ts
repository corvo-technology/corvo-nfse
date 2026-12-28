/**
 * The national digits of a Brazilian phone (area code and number), or `null` when it is not one.
 * Accepts the usual punctuation and the +55 country code. The web form applies the same rule
 * (web/lib/implementation.ts).
 */
export function brazilianPhone(value: string): string | null {
  const text = value.trim();
  if (!/^\+?[\d ().-]+$/.test(text)) return null;
  let digits = text.replace(/\D/g, '');
  const withCountry = digits.startsWith('55') && digits.length >= 12;
  if (text.startsWith('+') && !withCountry) return null;
  if (withCountry) digits = digits.slice(2);
  // Area codes have no zero; mobiles have 9 digits starting with 9, landlines 8 starting with 2 to 5.
  return /^[1-9]{2}(9\d{8}|[2-5]\d{7})$/.test(digits) ? digits : null;
}

export function formatBrazilianPhone(digits: string): string {
  return digits.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
}
