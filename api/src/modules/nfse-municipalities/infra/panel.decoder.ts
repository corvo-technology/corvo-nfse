import { PanelRejectedError } from '../domain/municipality-list';

/**
 * Reads a `querydata` answer of a Power BI report published on the web. Rows come compressed: a bit
 * of `R` says "same value as the row above", a bit of `Ø` says "null", `C` carries the other values
 * in order, and a column with a dictionary (`DN`) carries the index into `ValueDicts`.
 */

interface ColumnSchema {
  N?: string;
  DN?: string;
}

interface CompressedRow {
  S?: ColumnSchema[];
  C?: unknown[];
  R?: number;
  Ø?: number;
  [key: string]: unknown;
}

interface DataSet {
  IC?: boolean;
  RT?: unknown;
  PH?: { DM0?: CompressedRow[] }[];
  ValueDicts?: Record<string, unknown[]>;
}

interface QueryData {
  results?: {
    result?: {
      data?: {
        descriptor?: { Select?: { Name?: string }[] };
        dsr?: { DS?: DataSet[] };
      };
    };
  }[];
}

type Dictionaries = Record<string, unknown[]>;

function completeTable(dataSet: DataSet | undefined): CompressedRow[] {
  const rows = dataSet?.PH?.[0]?.DM0;
  if (!Array.isArray(rows) || rows.length === 0)
    throw new PanelRejectedError('The panel answered without a table');
  // IC = "is complete"; RT = token to ask for the rest.
  if (dataSet?.IC !== true || dataSet.RT !== undefined)
    throw new PanelRejectedError('The panel answered with a truncated table');
  return rows;
}

function sameColumns(
  schema: ColumnSchema[],
  names: string[] | undefined,
  columns: readonly string[],
): boolean {
  return (
    schema.length === columns.length &&
    schema.every((column, i) => column.N === `G${i}`) &&
    (!names ||
      (names.length === columns.length &&
        columns.every((column, i) => names[i].endsWith(column))))
  );
}

function lookUp(
  value: unknown,
  dictionary: string | undefined,
  dictionaries: Dictionaries,
): unknown {
  if (!dictionary || typeof value !== 'number') return value;
  const entry = dictionaries[dictionary]?.[value];
  if (entry === undefined)
    throw new PanelRejectedError('The panel points outside its dictionary');
  return entry;
}

function decodeRow(
  row: CompressedRow,
  previous: unknown[],
  schema: ColumnSchema[],
  dictionaries: Dictionaries,
): unknown[] {
  const values = row.C ?? [];
  let next = 0;
  const written = (i: number): unknown => {
    // A table of one row may name the values (G0, G1...) instead of listing them.
    const named = row[`G${i}`];
    if (row.C === undefined && named !== undefined) return named;
    if (next >= values.length)
      throw new PanelRejectedError('A row of the panel is missing values');
    return values[next++];
  };
  return schema.map((column, i) => {
    if (((row.R ?? 0) >> i) & 1) return previous[i];
    if (((row['Ø'] ?? 0) >> i) & 1) return null;
    return lookUp(written(i), column.DN, dictionaries);
  });
}

export function decodePanelTable(
  body: unknown,
  columns: readonly string[],
): unknown[][] {
  const data = (body as QueryData | null)?.results?.[0]?.result?.data;
  const dataSet = data?.dsr?.DS?.[0];
  const rows = completeTable(dataSet);
  const schema = rows[0].S ?? [];
  const names = data?.descriptor?.Select?.map((column) => column.Name ?? '');
  if (!sameColumns(schema, names, columns))
    throw new PanelRejectedError('The panel answered with other columns');

  let previous: unknown[] = columns.map(() => null);
  return rows.map((row) => {
    previous = decodeRow(row, previous, schema, dataSet?.ValueDicts ?? {});
    return previous;
  });
}
