import { UnprocessableEntityException } from '@nestjs/common';

export const TITLE_MIN = 3;
export const TITLE_MAX = 80;
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 1000;

interface Issue {
  field: string;
  code: string;
  message: string;
}

/** Trimmed plain text, or an issue when the size is out of range. The text is never interpreted. */
function plain(
  field: string,
  value: unknown,
  min: number,
  max: number,
  issues: Issue[],
): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min)
    issues.push({
      field,
      code: 'too_short',
      message: `${field} must have at least ${min} characters`,
    });
  else if (text.length > max)
    issues.push({
      field,
      code: 'too_long',
      message: `${field} must have up to ${max} characters`,
    });
  return text;
}

function reject(issues: Issue[]): never {
  throw new UnprocessableEntityException({
    code: 'ROADMAP_TEXT_INVALID',
    message: 'Invalid roadmap text',
    details: issues,
  });
}

/** A suggestion of a customer: title 3 to 80 characters, description 10 to 1000. */
export function suggestionText(input: {
  title: unknown;
  description: unknown;
}): { title: string; description: string } {
  const issues: Issue[] = [];
  const title = plain('title', input.title, TITLE_MIN, TITLE_MAX, issues);
  const description = plain(
    'description',
    input.description,
    DESCRIPTION_MIN,
    DESCRIPTION_MAX,
    issues,
  );
  if (issues.length > 0) reject(issues);
  return { title, description };
}

/**
 * The text of an item written by the owner (same limits). `null` or an empty string clear the English
 * text; the Portuguese one is required, so a missing or short value is rejected, never cleared.
 */
export function ownerText(
  input: {
    titlePt?: unknown;
    descriptionPt?: unknown;
    titleEn?: unknown;
    descriptionEn?: unknown;
  },
  options: { requirePt: boolean },
): {
  titlePt?: string;
  descriptionPt?: string;
  titleEn?: string | null;
  descriptionEn?: string | null;
} {
  const issues: Issue[] = [];
  const out: ReturnType<typeof ownerText> = {};
  const pt = (
    key: 'titlePt' | 'descriptionPt',
    min: number,
    max: number,
  ): void => {
    if (input[key] === undefined && !options.requirePt) return;
    out[key] = plain(key, input[key], min, max, issues);
  };
  pt('titlePt', TITLE_MIN, TITLE_MAX);
  pt('descriptionPt', DESCRIPTION_MIN, DESCRIPTION_MAX);
  const en = (
    key: 'titleEn' | 'descriptionEn',
    min: number,
    max: number,
  ): void => {
    const value = input[key];
    if (value === undefined) return;
    if (value === null || (typeof value === 'string' && value.trim() === '')) {
      out[key] = null;
      return;
    }
    out[key] = plain(key, value, min, max, issues);
  };
  en('titleEn', TITLE_MIN, TITLE_MAX);
  en('descriptionEn', DESCRIPTION_MIN, DESCRIPTION_MAX);
  if (issues.length > 0) reject(issues);
  return out;
}
