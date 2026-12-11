import type { ParsedRow } from './parse-spreadsheet';

export type NormalizedRow = {
  item: Record<string, unknown>;
  /** Prestador CNPJ, digits only, when the row carries one. */
  cnpjPrestador?: string;
};

const digits = (value: string | undefined) =>
  value ? value.replace(/\D/g, '') : '';

/** CPF digits or CNPJ (letters allowed since 2026) without punctuation, uppercased. */
const taxIdOf = (value: string | undefined) =>
  value ? value.replace(/[^0-9A-Za-z]/g, '').toUpperCase() : '';

/** Excel turns a CPF/CNPJ typed as a number into digits without the leading zeros: put them back. */
function restoreZeros(value: string, kind: 'person' | 'company'): string {
  if (/[A-Z]/.test(value)) return value;
  if (kind === 'company')
    return value.length >= 8 && value.length < 14
      ? value.padStart(14, '0')
      : value;
  if (value.length >= 9 && value.length < 11) return value.padStart(11, '0');
  return value.length >= 12 && value.length < 14
    ? value.padStart(14, '0')
    : value;
}

/**
 * Reais as text to a number with exact cents. Anything unreadable comes back untouched,
 * so the invoice validation rejects it with its own catalog error.
 */
function parseAmount(raw: string | undefined): number | string | undefined {
  if (raw === undefined) return undefined;
  const text = raw.replace(/R\$/i, '').replace(/\s/g, '');
  let integer: string;
  let cents: string;
  if (/^\d{1,3}(\.\d{3})*,\d+$/.test(text) || /^\d+,\d+$/.test(text)) {
    [integer = '', cents = ''] = text.replaceAll('.', '').split(',');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    integer = text.replaceAll('.', '');
    cents = '';
  } else if (/^\d+(\.\d+)?$/.test(text)) {
    [integer = '', cents = ''] = text.split('.');
  } else return raw;
  if (cents.length > 2) return raw;
  const total = Number(integer) * 100 + Number(cents.padEnd(2, '0'));
  return Number.isSafeInteger(total) ? total / 100 : raw;
}

function parseDate(raw: string | undefined, today: string): string {
  if (raw === undefined) return today;
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  const iso = br
    ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`
    : /^\d{4}-\d{2}-\d{2}/.test(raw)
      ? raw.slice(0, 10)
      : null;
  if (!iso) return raw;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === iso
    ? iso
    : raw;
}

const NO_TAX_ID_REASON: Record<string, string> = {
  dispensado: 'exempt',
  exempt: 'exempt',
  naoexigido: 'not_required',
  notrequired: 'not_required',
};

/**
 * A customer abroad, when any of its columns is filled. The cells go through as typed: the
 * invoice validation reports what is missing or invalid with its own catalog errors.
 */
function foreignCustomer(
  cells: ParsedRow['cells'],
): Record<string, string> | undefined {
  const pick = (value: string | undefined) => value?.trim() || undefined;
  const reason = pick(cells.tomadorSemNif);
  const fields: Record<string, string | undefined> = {
    taxId: pick(cells.tomadorNif),
    noTaxIdReason: reason
      ? (NO_TAX_ID_REASON[
          reason
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z]/g, '')
        ] ?? reason)
      : undefined,
    country: pick(cells.tomadorPais)?.toUpperCase(),
    postalCode: pick(cells.tomadorCodigoPostal),
    city: pick(cells.tomadorCidade),
    region: pick(cells.tomadorRegiao),
    street: pick(cells.tomadorLogradouro),
    number: pick(cells.tomadorNumero),
    district: pick(cells.tomadorBairro),
    complement: pick(cells.tomadorComplemento),
  };
  const filled = Object.fromEntries(
    Object.entries(fields).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  return Object.keys(filled).length > 0 ? filled : undefined;
}

export function normalizeRow(
  cells: ParsedRow['cells'],
  today: string,
): NormalizedRow {
  const customer: Record<string, string> = {};
  const taxId = restoreZeros(taxIdOf(cells.tomadorDocumento), 'person');
  if (taxId) customer.taxId = taxId;
  if (cells.tomadorNome?.trim()) customer.name = cells.tomadorNome.trim();
  if (cells.tomadorEmail?.trim()) customer.email = cells.tomadorEmail.trim();
  const foreign = foreignCustomer(cells);

  const service: Record<string, string> = {};
  if (cells.descricao?.trim()) service.description = cells.descricao.trim();
  if (cells.codigoServico?.trim())
    service.code = digits(cells.codigoServico) || cells.codigoServico.trim();

  const item: Record<string, unknown> = {
    service,
    amount: parseAmount(cells.valor),
    competenceDate: parseDate(cells.dataCompetencia, today),
  };
  if (foreign) item.customer = { ...customer, foreign };
  else if (Object.keys(customer).length) item.customer = customer;
  if (cells.pedido?.trim()) item.purchaseOrder = cells.pedido.trim();
  if (cells.observacoes?.trim()) item.notes = cells.observacoes.trim();
  const cnpj = restoreZeros(taxIdOf(cells.cnpjPrestador), 'company');
  return cnpj ? { item, cnpjPrestador: cnpj } : { item };
}
