import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes in base64url: 43 characters. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export function newDownloadToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashDownloadToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A token that cannot be ours is refused before it reaches the database. */
export function isDownloadTokenShape(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}
