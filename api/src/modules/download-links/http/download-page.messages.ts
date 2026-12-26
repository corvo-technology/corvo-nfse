/** Strict policy for these answers: nothing may load, run or frame. */
export const DOWNLOAD_PAGE_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Unknown, malformed or revoked token. */
export const INVALID_LINK_MESSAGE = 'Link inválido ou substituído.';

/** The note was cancelled (or is being cancelled): its files are no longer offered. */
export const CANCELLED_MESSAGE = 'Esta nota foi cancelada.';

/** The note exists but its files cannot be served right now. */
export const UNAVAILABLE_MESSAGE =
  'Arquivo indisponível. Tente novamente em alguns minutos.';
