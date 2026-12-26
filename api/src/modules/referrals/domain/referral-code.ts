import { randomBytes } from 'node:crypto';

/** 32 symbols without look-alikes (no 0/o, 1/l/i): 12 of them are 60 bits. */
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz_';
export const REFERRAL_CODE_LENGTH = 12;
const PATTERN = new RegExp(`^[${ALPHABET}]{${REFERRAL_CODE_LENGTH}}$`);

export function newReferralCode(): string {
  return [...randomBytes(REFERRAL_CODE_LENGTH)]
    .map((byte) => ALPHABET[byte % ALPHABET.length])
    .join('');
}

export function isReferralCode(value: unknown): value is string {
  return typeof value === 'string' && PATTERN.test(value);
}

/** Cookie the web sets when someone opens a referral link; read at account creation. */
export const REFERRAL_COOKIE = 'corvo_ref';
