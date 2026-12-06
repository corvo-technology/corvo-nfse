export function maskTaxID(value?: string | null): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[.\s/-]/g, '');
  if (!cleaned) return null;
  if (cleaned.length <= 4) return '*'.repeat(cleaned.length);
  return `${'*'.repeat(cleaned.length - 4)}${cleaned.slice(-4)}`;
}

export function maskPixKey(value?: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;

  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const visibleLocal = local.slice(0, 2);
    return `${visibleLocal}${'*'.repeat(Math.max(3, local.length - 2))}@${domain}`;
  }

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 6) {
    return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
  }

  if (trimmed.length <= 8) return `${trimmed.slice(0, 1)}***`;
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`;
}

/**
 * Hides every CPF or CNPJ written in a free text (formatted or plain digits) so the text is safe
 * to show: a message about a refusal must never carry the tax id of an accountant or a company.
 */
export function maskTaxIdsInText(text: string | null): string | null {
  if (text === null) return null;
  return text
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, '[CNPJ oculto]')
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF oculto]');
}
