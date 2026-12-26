import { createHash } from 'node:crypto';

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 500;

/** XML (and layout) that already passed the XSD in this process, with the time it was remembered. */
const validated = new Map<string, number>();

function keyOf(xml: string, layout: string): string {
  return createHash('sha256')
    .update(layout)
    .update('\0')
    .update(xml)
    .digest('hex');
}

/**
 * The XSD check is the most expensive step of an emission (the schema is compiled again on every
 * call). The DpsBuilder validates the XML and, moments later, the fiscal client would validate
 * the very same XML again before signing it. This remembers, in memory only, the exact XML (plus
 * layout) that already passed, so the second check can be skipped.
 *
 * It only matches the identical bytes under the identical layout: a DPS that did not come from
 * the builder, or that changed after it, is not found here and is still validated in full.
 */
export function rememberValidatedDpsXml(
  xml: string,
  layout: string,
  now: number = Date.now(),
): void {
  const key = keyOf(xml, layout);
  validated.delete(key);
  validated.set(key, now);
  while (validated.size > MAX_ENTRIES) {
    const oldest = validated.keys().next();
    if (oldest.done) break;
    validated.delete(oldest.value);
  }
}

export function wasDpsXmlValidated(
  xml: string,
  layout: string,
  now: number = Date.now(),
): boolean {
  const storedAt = validated.get(keyOf(xml, layout));
  if (storedAt === undefined) return false;
  if (now - storedAt > TTL_MS) {
    validated.delete(keyOf(xml, layout));
    return false;
  }
  return true;
}

export function clearValidatedDpsXml(): void {
  validated.clear();
}
