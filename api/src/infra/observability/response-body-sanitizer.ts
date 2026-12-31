/**
 * Turns the body of a government response into text that is safe to log and to send to Sentry:
 * secrets, certificates and fiscal identifiers are masked FIRST, then the result is cut to a byte
 * budget. Never throws: an absent, circular or unexpected body just gives a shorter answer.
 *
 * Runs synchronously inside the fiscal flow, so every step is linear in the input (or bounded per
 * position): no unbounded nested quantifiers, no lazy scans that restart at every character.
 *  - A JSON body is parsed and walked: values are masked by field name and every string is masked
 *    already decoded (so `1` and friends cannot hide anything).
 *  - Anything else is treated as text: common encodings (entities, %XX, \uXXXX) are decoded first,
 *    then defensive rules run.
 */

export const RESPONSE_BODY_MAX_BYTES = 2048;
/** Only this much of a body is even looked at, so a huge page cannot make the masking slow. */
const INPUT_LIMIT_CHARS = 256 * 1024;
const MAX_DEPTH = 24;
const MAX_NODES = 20_000;
const MAX_KEY_CHARS = 256;

/** Field / element / key names (lowercased, punctuation removed) whose value is never shown. */
const SECRET_NAME =
  /password|passwd|passphrase|pwd|senha|secret|token|apikey|authorization|cookie|pfx|p12|pkcs|privatekey|certificate|certificado|x509|credential|signature|bearer|jwt/;
const DOC_NAME = /cpf|cnpj/;

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isSecretName(name: string): boolean {
  return SECRET_NAME.test(normalizeName(name));
}

function isDocName(name: string): boolean {
  return DOC_NAME.test(normalizeName(name));
}

/* ------------------------------------------------------------------ decoding */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  sol: '/',
  bsol: '\\',
  period: '.',
  colon: ':',
  equals: '=',
  comma: ',',
  hyphen: '-',
  dash: '-',
  lpar: '(',
  rpar: ')',
  commat: '@',
  num: '#',
};

function codePointToString(code: number): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return '';
  if (code >= 0xd800 && code <= 0xdfff) return '';
  return String.fromCodePoint(code);
}

function decodeOnce(text: string): string {
  let out = text;
  if (out.includes('&'))
    out = out.replace(
      /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,8}));/g,
      (all: string, dec?: string, hex?: string, name?: string) => {
        if (dec) return codePointToString(parseInt(dec, 10));
        if (hex) return codePointToString(parseInt(hex, 16));
        return name !== undefined && name in NAMED_ENTITIES
          ? NAMED_ENTITIES[name]
          : all;
      },
    );
  if (out.includes('%'))
    out = out.replace(/%([0-7][0-9a-fA-F])/g, (_all: string, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
  if (out.includes('\\'))
    out = out.replace(
      /\\u([0-9a-fA-F]{4})|\\(["'/])|\\([nrt])/g,
      (_all: string, hex?: string, char?: string, space?: string) => {
        if (hex) return String.fromCharCode(parseInt(hex, 16));
        if (space) return space === 'n' ? '\n' : space === 'r' ? '\r' : '\t';
        return char ?? '';
      },
    );
  return out;
}

/** Entities, percent-escapes and unicode escapes, also when stacked (a few rounds at most). */
function decodeText(text: string): string {
  let current = text;
  for (let round = 0; round < 3; round++) {
    const next = decodeOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

/* --------------------------------------------------------------- text rules */

/** Start of a key=value pair: the separator is found first, the key is read backwards (≤ 64 chars). */
const SEPARATOR = /(["']?)(\s{0,8})([:=])(\s{0,8})/g;
const KEY_CHAR = /[A-Za-z0-9_.\-[\]]/;
const MAX_KEY_LENGTH = 64;

function isLineOnly(key: string): boolean {
  return /authorization|cookie/.test(normalizeName(key));
}

/** Where a quoted value ends (after the closing quote), or the end of the text if it never closes. */
function quotedEnd(text: string, start: number): number {
  const quote = text[start];
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === '\\') index += 2;
    else if (char === quote) return index + 1;
    else index++;
  }
  return text.length;
}

/** A `{...}` / `[...]` value (invalid JSON, so it was not walked): to its end, or to the end of the text. */
function bracketedEnd(text: string, start: number): number {
  let depth = 0;
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'") {
      index = quotedEnd(text, index);
      continue;
    }
    if (char === '{' || char === '[') depth++;
    else if (char === '}' || char === ']') {
      depth--;
      if (depth <= 0) return index + 1;
    }
    index++;
  }
  return text.length;
}

function unquotedEnd(
  text: string,
  start: number,
  stopAtSpace: boolean,
  lineOnly: boolean,
): number {
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (
      char === '\r' ||
      char === '\n' ||
      char === '<' ||
      char === '>' ||
      char === '\\'
    )
      break;
    if (!lineOnly) {
      if (
        char === ',' ||
        char === ';' ||
        char === '}' ||
        char === ']' ||
        char === '&' ||
        char === '"' ||
        char === "'"
      )
        break;
      if (stopAtSpace && (char === ' ' || char === '\t')) break;
    }
    index++;
  }
  return index;
}

/** `key: value`, `key=value`, `"key":"value"`, `'key': 'value'`, also unterminated or nested values. */
function maskKeyValues(text: string): string {
  let out = '';
  let last = 0;
  SEPARATOR.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SEPARATOR.exec(text))) {
    let keyStart = match.index;
    const floor = Math.max(last, match.index - MAX_KEY_LENGTH);
    while (keyStart > floor && KEY_CHAR.test(text[keyStart - 1])) keyStart--;
    const key = text.slice(keyStart, match.index);
    if (!key) continue;
    const secret = isSecretName(key);
    const doc = !secret && isDocName(key);
    if (!secret && !doc) continue;

    const valueStart = match.index + match[0].length;
    const first = text[valueStart];
    let end: number;
    let replacement = '[REDACTED]';
    if (doc) {
      const digits = /^\d{6,14}(?!\w)/.exec(
        text.slice(valueStart, valueStart + 20),
      );
      if (!digits) continue;
      end = valueStart + digits[0].length;
      replacement = '[REDACTED_DOC]';
    } else if (first === '"' || first === "'") {
      end = quotedEnd(text, valueStart);
      replacement = `${first}[REDACTED]${first}`;
    } else if (first === '{' || first === '[') {
      end = bracketedEnd(text, valueStart);
    } else {
      end = unquotedEnd(text, valueStart, match[3] === '=', isLineOnly(key));
    }
    if (end <= valueStart) continue;
    out += text.slice(last, valueStart) + replacement;
    last = end;
    SEPARATOR.lastIndex = end;
  }
  return out + text.slice(last);
}

const OPEN_TAG = /<([A-Za-z_][\w.:-]*)(?=[\s>/])[^<>]*>/g;

const WHITESPACE = /\s/;

/** ASCII-only case fold (tag names are ASCII); never changes string length. */
function foldAscii(code: number): number {
  return code >= 65 && code <= 90 ? code + 32 : code;
}

/**
 * Finds `</name\s*>` (name compared case-insensitively) at or after `from`,
 * without building a RegExp from the response body and without lowercasing
 * the text (which could shift indices). Offsets refer to the original text.
 */
function findClosingTag(
  text: string,
  name: string,
  from: number,
): { start: number; end: number } | null {
  let pos = text.indexOf('</', from);
  while (pos !== -1) {
    const nameStart = pos + 2;
    let i = 0;
    while (
      i < name.length &&
      nameStart + i < text.length &&
      foldAscii(text.charCodeAt(nameStart + i)) ===
        foldAscii(name.charCodeAt(i))
    ) {
      i++;
    }
    if (i === name.length) {
      let end = nameStart + i;
      while (end < text.length && WHITESPACE.test(text[end])) end++;
      if (text[end] === '>') return { start: pos, end: end + 1 };
    }
    pos = text.indexOf('</', pos + 2);
  }
  return null;
}

/** `<senha>x</senha>`, `<pfx>..</pfx>`, `<ds:X509Certificate>..`: the whole element, or to the end if open. */
function maskSensitiveElements(text: string): string {
  if (!text.includes('<')) return text;
  let out = '';
  let last = 0;
  OPEN_TAG.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = OPEN_TAG.exec(text))) {
    if (match[0].endsWith('/>') || !isSecretName(match[1])) continue;
    const bodyStart = match.index + match[0].length;
    const closing = findClosingTag(text, match[1], bodyStart);
    out +=
      text.slice(last, bodyStart) +
      '[REDACTED]' +
      (closing ? text.slice(closing.start, closing.end) : '');
    if (!closing) return out;
    last = closing.end;
    OPEN_TAG.lastIndex = last;
  }
  return out + text.slice(last);
}

function isBase64Credential(value: string): boolean {
  if (value.length < 8 || value.length % 4 !== 0) return false;
  return /[0-9=+/]/.test(value) || /[A-Z]/.test(value.slice(1));
}

/** `Bearer x` anywhere, and `Basic <base64>` outside a recognised header. */
function maskAuthSchemes(text: string): string {
  return text.replace(
    /\b(Bearer|Basic)\s{1,16}([A-Za-z0-9._~+/=-]+)/gi,
    (all: string, scheme: string, value: string) =>
      scheme.toLowerCase() === 'basic' && !isBase64Credential(value)
        ? all
        : `${scheme} [REDACTED]`,
  );
}

/** A JWT is `eyJ...` dot-separated; the runs are found in one pass, not with a backtracking search. */
function maskJwt(text: string): string {
  if (!text.includes('eyJ')) return text;
  return text.replace(/[\w.-]{16,}/g, (run: string) => {
    if (!run.includes('eyJ')) return run;
    const parts = run.split('.');
    let offset = 0;
    for (let index = 0; index < parts.length - 1; index++) {
      if (parts[index].startsWith('eyJ') && parts[index].length >= 8)
        return `${run.slice(0, offset)}[REDACTED_JWT]`;
      offset += parts[index].length + 1;
    }
    return run;
  });
}

/** Email: the local part and each domain label are length-bounded, so no position costs more than a constant. */
const EMAIL = /[\w.%+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g;

const BASE64_CHUNK = /[A-Za-z0-9+/]{4,}={0,2}/g;
const LINE_BREAK_GAP = /^(?:[ \t]|\r|\n|\\[rnt]){1,8}$/;

/**
 * A certificate/PFX in base64 without its PEM frame: one long run, or full-width lines (a chunk of
 * 32+ characters) glued by line breaks that add up to 100+ characters.
 */
function maskBase64Blobs(text: string): string {
  const spans: Array<[number, number]> = [];
  let start = -1;
  let end = -1;
  let total = 0;
  let chunks = 0;
  let lastLength = 0;
  const flush = () => {
    if (start >= 0 && ((chunks === 1 && total >= 120) || total >= 100))
      spans.push([start, end]);
    start = -1;
  };
  BASE64_CHUNK.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BASE64_CHUNK.exec(text))) {
    const from = match.index;
    const to = from + match[0].length;
    if (
      start >= 0 &&
      lastLength >= 32 &&
      from - end <= 8 &&
      LINE_BREAK_GAP.test(text.slice(end, from)) &&
      /[\r\n]|\\[rn]/.test(text.slice(end, from))
    ) {
      end = to;
      total += match[0].length;
      chunks++;
    } else {
      flush();
      start = from;
      end = to;
      total = match[0].length;
      chunks = 1;
    }
    lastLength = match[0].length;
  }
  flush();
  if (!spans.length) return text;
  let out = '';
  let last = 0;
  for (const [from, to] of spans) {
    out += `${text.slice(last, from)}[REDACTED_BLOB]`;
    last = to;
  }
  return out + text.slice(last);
}

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // Certificates and keys: the whole PEM block, also the one that never reaches its END line.
  [/-----BEGIN[\s\S]*?(?:-----END[^-]*-----|$)/g, '[REDACTED_PEM]'],
  // XML signature material; an unterminated element goes to the end.
  [
    /<(?:\w+:)?(X509Certificate|SignatureValue|DigestValue|X509Data|KeyInfo)\b[\s\S]*?(?:<\/(?:\w+:)?\1\s*>|$)/gi,
    '[REDACTED_XML_SIGNATURE]',
  ],
  [
    /<(?:\w+:)?Signature\b[\s\S]*?(?:<\/(?:\w+:)?Signature\s*>|$)/gi,
    '[REDACTED_XML_SIGNATURE]',
  ],
];

const DOCUMENT_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // CNPJ, formatted: numeric and alphanumeric. Keeps the first two characters and the branch/check.
  [
    /(?<![A-Za-z0-9])([A-Z0-9]{2})\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/([A-Z0-9]{4}-\d{2})(?![A-Za-z0-9])/g,
    '$1.***.***/$2',
  ],
  [/(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g, '***.***.***-**'],
];

/** Long fiscal ids (DPS id, access key) carry a CNPJ/CPF, also with a letter prefix or an alphanumeric CNPJ. */
function maskLongIds(text: string): string {
  return text.replace(/[A-Za-z0-9]{20,}/g, (token) =>
    token.replace(/\D/g, '').length >= 10 ? '[REDACTED_ID]' : token,
  );
}

function maskDigitRun(run: string): string {
  if (run.length === 14)
    return `${run.slice(0, 2)}.***.***/${run.slice(8, 12)}-${run.slice(12)}`;
  if (run.length === 11) return '***.***.***-**';
  return '[REDACTED_ID]';
}

// A CNPJ shows as 11.***.***\/0001-81 (first two characters, branch and check digits); a CPF and
// other long digit runs show nothing.
function maskDigits(text: string): string {
  return text.replace(/(?<!\d)\d{11,}(?!\d)/g, (run) => maskDigitRun(run));
}

/** An alphanumeric CNPJ without punctuation: 12 uppercase letters/digits (one digit at least) and 2 digits. */
function maskAlphanumericCnpj(text: string): string {
  return text.replace(
    /(?<![A-Za-z0-9])(?=[A-Z0-9]{0,11}\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{12}\d{2}(?![A-Za-z0-9])/g,
    (run) => `${run.slice(0, 2)}.***.***/${run.slice(8, 12)}-${run.slice(12)}`,
  );
}

export function maskSensitiveText(text: string): string {
  let masked = decodeText(text);
  for (const [pattern, replacement] of RULES)
    masked = masked.replace(pattern, replacement);
  masked = maskSensitiveElements(masked);
  masked = maskKeyValues(masked);
  masked = maskAuthSchemes(masked);
  masked = maskJwt(masked);
  masked = masked.replace(EMAIL, '[REDACTED_EMAIL]');
  masked = maskBase64Blobs(masked);
  for (const [pattern, replacement] of DOCUMENT_RULES)
    masked = masked.replace(pattern, replacement);
  return maskAlphanumericCnpj(maskDigits(maskLongIds(masked)));
}

/* ----------------------------------------------------------------- JSON walk */

type WalkState = { budget: number; nodes: number; truncated: boolean };

function maskString(value: string, state: WalkState): string {
  if (state.budget <= 0) {
    state.truncated = true;
    return '[Truncated]';
  }
  let text = value;
  if (text.length > state.budget) {
    text = text.slice(0, state.budget);
    state.truncated = true;
  }
  state.budget -= text.length;
  return maskSensitiveText(text);
}

function walk(
  value: unknown,
  depth: number,
  ancestors: Set<object>,
  state: WalkState,
): unknown {
  switch (typeof value) {
    case 'string':
      return maskString(value, state);
    case 'number': {
      // A number can be a CNPJ/CPF; small ones (`403`) come back untouched and stay numbers.
      const masked = maskSensitiveText(String(value));
      return masked === String(value) ? value : masked;
    }
    case 'boolean':
      return value;
    case 'bigint':
      return maskSensitiveText(value.toString());
    case 'object':
      break;
    default:
      return undefined;
  }
  if (value === null) return null;
  if (ancestors.has(value)) return '[Circular]';
  if (depth >= MAX_DEPTH || ++state.nodes > MAX_NODES) {
    state.truncated = true;
    return '[Truncated]';
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return '[Binary]';

  ancestors.add(value);
  try {
    if (Array.isArray(value))
      return value.map((item: unknown) =>
        walk(item, depth + 1, ancestors, state),
      );
    const out: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    for (const key of Object.keys(value)) {
      let item: unknown;
      try {
        item = (value as Record<string, unknown>)[key];
      } catch {
        item = '[Unreadable]';
      }
      const shownKey = maskSensitiveText(key.slice(0, MAX_KEY_CHARS));
      if (isSecretName(key)) out[shownKey] = '[REDACTED]';
      else if (
        isDocName(key) &&
        (typeof item === 'number' ||
          (typeof item === 'string' && /^\s*\d{6,14}\s*$/.test(item)))
      )
        out[shownKey] = '[REDACTED_DOC]';
      else out[shownKey] = walk(item, depth + 1, ancestors, state);
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

function parseJson(raw: string): unknown {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  if (!/^\s*[{[]/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function toText(body: unknown): string | undefined {
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body) || body instanceof Uint8Array)
    return Buffer.from(body.subarray(0, INPUT_LIMIT_CHARS * 4)).toString(
      'utf8',
    );
  return undefined;
}

/** Masked text of the body, before whitespace folding and truncation. */
function maskBody(body: unknown): { text: string; capped: boolean } {
  if (body === undefined || body === null) return { text: '', capped: false };
  const raw = toText(body);
  if (raw !== undefined) {
    const capped = raw.length > INPUT_LIMIT_CHARS;
    const limited = capped ? raw.slice(0, INPUT_LIMIT_CHARS) : raw;
    const parsed = parseJson(limited);
    if (parsed !== undefined && parsed !== null && typeof parsed === 'object') {
      const state: WalkState = {
        budget: INPUT_LIMIT_CHARS,
        nodes: 0,
        truncated: false,
      };
      const walked = walk(parsed, 0, new Set(), state);
      return {
        text: JSON.stringify(walked) ?? '',
        capped: capped || state.truncated,
      };
    }
    return { text: maskSensitiveText(limited), capped };
  }
  if (typeof body === 'object') {
    const state: WalkState = {
      budget: INPUT_LIMIT_CHARS,
      nodes: 0,
      truncated: false,
    };
    const walked = walk(body, 0, new Set(), state);
    return { text: JSON.stringify(walked) ?? '', capped: state.truncated };
  }
  if (
    typeof body === 'number' ||
    typeof body === 'boolean' ||
    typeof body === 'bigint'
  )
    return { text: maskSensitiveText(String(body)), capped: false };
  return { text: '', capped: false };
}

/** At most `maxBytes` of UTF-8, never splitting a character. */
export function truncateUtf8(text: string, maxBytes: number): string {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end--;
  return buffer.subarray(0, end).toString('utf8');
}

export function sanitizeResponseBody(
  body: unknown,
  maxBytes: number = RESPONSE_BODY_MAX_BYTES,
): { text: string; truncated: boolean } {
  try {
    const { text: masked, capped } = maskBody(body);
    // eslint-disable-next-line no-control-regex
    const compact = masked.replace(/[\s\u0000-\u001f]+/g, ' ').trim();
    const text = truncateUtf8(compact, maxBytes);
    return { text, truncated: capped || text.length < compact.length };
  } catch {
    return { text: '', truncated: false };
  }
}
