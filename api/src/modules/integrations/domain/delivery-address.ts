import type { DeliveryAddress } from './connector';

type Field = Exclude<keyof DeliveryAddress, 'source'>;

const clean = (value: unknown): string | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

/**
 * Keeps only what the platform really sent: blanks are left out, a zip needs 8 digits and a
 * state needs 2 letters. A country alone is not an address.
 */
export function deliveryAddressFrom(
  source: DeliveryAddress['source'],
  raw: Partial<Record<Field, unknown>>,
): DeliveryAddress | undefined {
  const zip = clean(raw.zip)?.replaceAll(/\D/g, '');
  const state = clean(raw.state);
  const fields: Record<Field, string | undefined> = {
    street: clean(raw.street),
    number: clean(raw.number),
    complement: clean(raw.complement),
    district: clean(raw.district),
    zip: zip?.length === 8 ? zip : undefined,
    city: clean(raw.city),
    state:
      state && /^[A-Za-z]{2}$/.test(state) ? state.toUpperCase() : undefined,
    country: clean(raw.country),
    municipalityCode: clean(raw.municipalityCode),
  };
  const sent = Object.entries(fields).filter(([, value]) => value);
  if (sent.every(([key]) => key === 'country')) return undefined;
  return { source, ...Object.fromEntries(sent) };
}
