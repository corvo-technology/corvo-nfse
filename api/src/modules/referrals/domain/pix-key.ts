import { isValidCnpj } from '@/shared/fiscal/cnpj';
import { isValidCpf } from '@/shared/fiscal/cpf';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RANDOM_KEY =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Pix key as the bank expects it (CPF/CNPJ digits, +55 phone, e-mail, random key) or null. */
export function normalizePixKey(input: string): string | null {
  const value = input.trim();
  if (!value || value.length > 100) return null;
  if (value.includes('@'))
    return EMAIL.test(value) ? value.toLowerCase() : null;
  if (RANDOM_KEY.test(value)) return value.toLowerCase();
  if (value.startsWith('+')) {
    const digits = value.slice(1).replace(/[\s().-]/g, '');
    return /^55\d{10,11}$/.test(digits) ? `+${digits}` : null;
  }
  const document = value.replace(/[\s./-]/g, '').toUpperCase();
  if (/^\d{11}$/.test(document) && isValidCpf(document)) return document;
  if (document.length === 14 && isValidCnpj(document)) return document;
  return null;
}

/** Enough to recognise the key, never enough to use it. */
export function maskPixKey(key: string): string {
  if (key.includes('@')) {
    const [local, domain] = key.split('@');
    return `${local.slice(0, Math.min(2, local.length - 1))}•••@${domain}`;
  }
  return `•••• ${key.slice(-4)}`;
}

/** The CPF or CNPJ a normalized key is made of, or null for the other kinds of key. */
export function pixKeyDocument(key: string): string | null {
  return /^(\d{11}|[0-9A-Z]{12}\d{2})$/.test(key) ? key : null;
}
