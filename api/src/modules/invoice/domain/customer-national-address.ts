/** National address of a tomador, as the DPS `toma/end/endNac` needs it. */
export interface NationalAddress {
  /** IBGE code of the city (7 digits). */
  readonly cityCode: string;
  /** CEP, 8 digits. */
  readonly zip: string;
  readonly street: string;
  readonly number: string;
  readonly district: string;
  readonly complement?: string;
}

interface AddressFields {
  readonly street?: string | null;
  readonly number?: string | null;
  readonly complement?: string | null;
  readonly district?: string | null;
  readonly zip?: string | null;
  readonly cityCode?: string | null;
  readonly municipalityCode?: string | null;
}

/**
 * The national address a customer carries, or null when something the DPS needs is
 * missing (city code, CEP, street, number or district). The city code falls back to
 * `municipalityCode`, which older requests already used for the customer city.
 */
export function nationalAddressOf(
  address: AddressFields | null | undefined,
): NationalAddress | null {
  if (!address) return null;
  const cityCode = (address.cityCode || address.municipalityCode || '').trim();
  const zip = (address.zip ?? '').replace(/\D/g, '');
  const street = (address.street ?? '').trim();
  const number = (address.number ?? '').trim();
  const district = (address.district ?? '').trim();
  if (
    !/^\d{7}$/.test(cityCode) ||
    !/^\d{8}$/.test(zip) ||
    !street ||
    !number ||
    !district
  )
    return null;
  const complement = (address.complement ?? '').trim();
  return {
    cityCode,
    zip,
    street,
    number,
    district,
    ...(complement ? { complement } : {}),
  };
}
