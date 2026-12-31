import { missingKey } from "./nfe-products";
import { SpreadsheetError, type SheetCell, type SheetRow } from "./spreadsheet";
import type { ProductBatchResult, ProductBatchRowError, ProductFavorite, ProductFavoriteInput } from "./types";

export const IMPORT_FIELDS = ["description", "code", "unitPrice", "unit", "ncm", "cfop", "cfopInterstate", "csosn", "origin", "gtin", "cest"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ImportValues = Record<ImportField, string>;
export interface ImportLine { line: number; values: ImportValues }

/** Header spellings accepted per field, already folded (no accents, letters and digits only). */
const ALIASES: Record<ImportField, string[]> = {
  description: ["nome", "nomedoproduto", "produto", "descricao", "name", "productname", "product", "description"],
  code: ["codigo", "codigodoproduto", "sku", "cod", "referencia", "code"],
  unitPrice: ["preco", "precounitario", "precodevenda", "valor", "price", "unitprice"],
  unit: ["unidade", "un", "und", "unit"],
  ncm: ["ncm"],
  cfop: ["cfop", "cfopnoestado", "cfopnoseuestado", "cfopdentrodoestado", "cfopinstate"],
  cfopInterstate: ["cfopoutroestado", "cfopparaoutroestado", "cfopforadoestado", "cfopinterestadual", "cfopotherstate", "cfopanotherstate"],
  csosn: ["csosn"],
  origin: ["origem", "origin"],
  gtin: ["codigodebarras", "codigodebarrasgtin", "gtin", "ean", "barcode", "barcodegtin"],
  cest: ["cest"],
};
export const foldText = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const foldHeader = (header: string) => foldText(header).replace(/[^a-z0-9]/g, "");

const TEMPLATE_CODE = "EXEMPLO-01";
const TEMPLATE_NAME = { pt: "Produto de exemplo (apague esta linha)", en: "Sample product (delete this row)" };

/** The CSV to download: the columns and one made-up row. The fiscal codes stay empty on purpose. */
export function templateCsv(locale: "pt" | "en"): string {
  const header = locale === "pt"
    ? ["Nome", "Código", "Preço", "Unidade", "NCM", "CFOP no estado", "CFOP outro estado", "CSOSN", "Origem", "Código de barras", "CEST"]
    : ["Name", "Code", "Price", "Unit", "NCM", "CFOP in state", "CFOP other state", "CSOSN", "Origin", "Barcode", "CEST"];
  const example = [TEMPLATE_NAME[locale], TEMPLATE_CODE, locale === "pt" ? "10,00" : "10.00", "UN", "", "", "", "", "", "", ""];
  // The BOM makes Excel read the accents.
  return `﻿${header.join(";")}\r\n${example.join(";")}\r\n`;
}

/** Excel drops the leading zero of a code kept as a number. */
const restoreZero = (cell: SheetCell, length: number) => (cell.number !== undefined && cell.text.length === length - 1 ? `0${cell.text}` : cell.text);
const digits = (text: string) => text.replace(/[\s.\-/]/g, "");

/** "R$ 1.234,56", "1234.5" or "1,234.56" as reais with up to 4 decimals; null when it is not a price. */
export function parsePrice(text: string): number | null {
  const clean = text.replace(/R\$/i, "").replace(/\s/g, "");
  let plain: string;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(clean)) plain = clean.replaceAll(".", "").replace(",", ".");
  else if (/^\d+(,\d+)?$/.test(clean)) plain = clean.replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(clean)) plain = clean.replaceAll(",", "");
  else if (/^\d+\.\d+$/.test(clean)) plain = clean;
  else return null;
  if ((plain.split(".")[1]?.length ?? 0) > 4) return null;
  const value = Number(plain);
  return value <= 99999999999 ? value : null;
}

function cellValue(field: ImportField, cell: SheetCell): string {
  switch (field) {
    // A number cell is already exact; kept with a comma so it is never read as thousands.
    case "unitPrice": return cell.number !== undefined ? String(Math.round(cell.number * 10000) / 10000).replace(".", ",") : cell.text;
    case "ncm": return digits(restoreZero(cell, 8));
    case "cest": return digits(restoreZero(cell, 7));
    case "cfop": case "cfopInterstate": case "gtin": return digits(cell.text);
    case "unit": return cell.text.toUpperCase();
    // "102, sem crédito" and "0 - nacional" keep only the code.
    case "csosn": return /^\d{3}(?!\d)/.exec(cell.text)?.[0] ?? cell.text;
    case "origin": return /^\d(?!\d)/.exec(cell.text)?.[0] ?? cell.text;
    default: return cell.text;
  }
}

/** The lines of the sheet, by field. The first row is the header. */
export function readLines(rows: SheetRow[]): ImportLine[] {
  const [header, ...body] = rows;
  const columns = (header?.cells ?? []).map((cell) => IMPORT_FIELDS.find((field) => ALIASES[field].includes(foldHeader(cell.text))));
  if (!columns.includes("description")) throw new MissingNameColumnError();
  const lines = body.map(({ line, cells }) => {
    const values = Object.fromEntries(IMPORT_FIELDS.map((field) => [field, ""])) as ImportValues;
    cells.forEach((cell, i) => {
      const field = columns[i];
      if (field && cell.text && !values[field]) values[field] = cellValue(field, cell);
    });
    return { line, values };
  // The example row of the template, left untouched, is not a product.
  }).filter(({ values }) => !(values.code === TEMPLATE_CODE && Object.values(TEMPLATE_NAME).includes(values.description)));
  if (lines.length === 0) throw new SpreadsheetError("empty");
  return lines;
}
export class MissingNameColumnError extends Error {}

const FORMATS: Partial<Record<ImportField, (value: string) => boolean>> = {
  description: (v) => v.length <= 120,
  code: (v) => v.length <= 60,
  unitPrice: (v) => parsePrice(v) !== null,
  unit: (v) => v.length <= 6,
  ncm: (v) => /^\d{8}$/.test(v),
  cfop: (v) => /^5\d{3}$/.test(v),
  cfopInterstate: (v) => /^6\d{3}$/.test(v),
  csosn: (v) => ["101", "102", "400", "500"].includes(v),
  origin: (v) => /^[0-8]$/.test(v),
  gtin: (v) => /^(\d{8}|\d{12,14})$/.test(v),
  cest: (v) => /^\d{7}$/.test(v),
};

export type ImportProblem =
  | { kind: "noName" }
  | { kind: "repeatedCode" | "repeatedName"; lines: number[] }
  | { kind: "invalid"; field: ImportField }
  | { kind: "nameTaken" }
  | { kind: "codeAmbiguous" }
  | { kind: "server"; errors: ProductBatchRowError[] };

export interface ReviewRow extends ImportLine {
  status: "new" | "update" | "problem";
  problem?: ImportProblem;
  target?: ProductFavorite;
  /** Fields of the saved product this line changes. */
  changed: ImportField[];
  /** What the product will still lack after saving. */
  missing: ReturnType<typeof missingKey>;
}

const key = (text: string) => text.trim().toLowerCase();

/** What goes to the API: an empty cell is left out, so a saved product keeps its value. */
export function toBatchItem(row: Pick<ReviewRow, "values" | "target">): ProductFavoriteInput {
  const v = row.values;
  const item: ProductFavoriteInput = { description: v.description.trim() };
  if (v.code) item.code = v.code.trim();
  if (v.unitPrice) item.unitPrice = parsePrice(v.unitPrice) ?? undefined;
  if (v.unit) item.unit = v.unit.trim().toUpperCase();
  else if (!row.target) item.unit = "UN";
  if (v.ncm) item.ncm = v.ncm;
  if (v.cfop) item.cfop = v.cfop;
  if (v.cfopInterstate) item.cfopInterstate = v.cfopInterstate;
  if (v.csosn) item.csosn = v.csosn as ProductFavoriteInput["csosn"];
  if (v.origin) item.origin = Number(v.origin);
  if (v.gtin) item.gtin = v.gtin;
  if (v.cest) item.cest = v.cest;
  return item;
}

/**
 * Compares the lines with the saved products the same way the API matches them: by code, otherwise
 * by name. `serverErrors` holds what the API refused, by line, until the person edits that line.
 */
export function reviewLines(lines: ImportLine[], products: ProductFavorite[], serverErrors: ReadonlyMap<number, ProductBatchRowError[]> = new Map()): ReviewRow[] {
  const group = <K>(items: Iterable<[K, number]>) => {
    const map = new Map<K, number[]>();
    for (const [k, line] of items) { const list = map.get(k); if (list) list.push(line); else map.set(k, [line]); }
    return map;
  };
  const byCode = new Map<string, ProductFavorite[]>(); const byName = new Map<string, ProductFavorite>();
  for (const product of products) {
    if (product.code) byCode.set(key(product.code), [...(byCode.get(key(product.code)) ?? []), product]);
    byName.set(key(product.description), product);
  }
  const codeLines = group(lines.filter((l) => l.values.code.trim()).map((l) => [key(l.values.code), l.line]));
  const nameLines = group(lines.filter((l) => l.values.description.trim()).map((l) => [key(l.values.description), l.line]));

  const rows = lines.map(({ line, values }) => {
    const code = key(values.code); const name = key(values.description);
    let problem: ImportProblem | undefined;
    let target: ProductFavorite | undefined;
    const matches = code ? (byCode.get(code) ?? []) : [];
    const sameName = name ? byName.get(name) : undefined;
    if (matches.length === 1) target = matches[0];
    else if (matches.length > 1) target = matches.find((p) => p.id === sameName?.id);
    const invalid = IMPORT_FIELDS.find((field) => values[field] !== "" && FORMATS[field]?.(values[field]) === false);
    const others = (map: Map<string, number[]>, k: string) => (map.get(k) ?? []).filter((other) => other !== line);

    if (!name) problem = { kind: "noName" };
    else if (code && others(codeLines, code).length) problem = { kind: "repeatedCode", lines: others(codeLines, code) };
    else if (others(nameLines, name).length) problem = { kind: "repeatedName", lines: others(nameLines, name) };
    else if (invalid) problem = { kind: "invalid", field: invalid };
    else if (matches.length > 1 && !target) problem = { kind: "codeAmbiguous" };
    else if (target && sameName && sameName.id !== target.id) problem = { kind: "nameTaken" };
    else if (!target && sameName) {
      // Another code means another item: a code is never replaced by matching the name.
      if (code && sameName.code) problem = { kind: "nameTaken" };
      else target = sameName;
    }
    if (!problem && serverErrors.has(line)) problem = { kind: "server", errors: serverErrors.get(line)! };
    return { line, values, target, problem };
  });

  // Two lines must never write on the same product.
  const targets = group(rows.filter((r) => r.target && !r.problem).map((r) => [r.target!.id, r.line]));
  return rows.map(({ line, values, target, problem }) => {
    const repeated = !problem && target ? (targets.get(target.id) ?? []).filter((other) => other !== line) : [];
    if (repeated.length) problem = { kind: "repeatedName", lines: repeated };
    const item = toBatchItem({ values, target });
    const changed = target ? IMPORT_FIELDS.filter((field) => {
      const next = item[field];
      if (next === undefined) return false;
      const current = target[field] ?? "";
      return field === "code" ? key(String(next)) !== key(String(current)) : String(next) !== String(current);
    }) : [];
    return {
      line, values, target, problem, changed,
      status: problem ? "problem" as const : target ? "update" as const : "new" as const,
      missing: missingKey({ ncm: values.ncm || (target?.ncm ?? null), cfop: values.cfop || (target?.cfop ?? null), cfopInterstate: values.cfopInterstate || (target?.cfopInterstate ?? null) }),
    };
  });
}

export const BATCH_SIZE = 200;

export interface BatchOutcome {
  created: number[];
  updated: number[];
  refused: Map<number, ProductBatchRowError[]>;
  /** Lines of the parts whose request failed: they can be sent again. */
  unsent: number[];
  error: unknown;
}

/** Sends the rows in parts of 200. A failed part does not stop the others. */
export async function sendInBatches(
  rows: Pick<ReviewRow, "line" | "values" | "target">[],
  send: (items: ProductFavoriteInput[]) => Promise<ProductBatchResult>,
  onProgress: (done: number, total: number) => void = () => undefined,
): Promise<BatchOutcome> {
  const outcome: BatchOutcome = { created: [], updated: [], refused: new Map(), unsent: [], error: null };
  for (let at = 0; at < rows.length; at += BATCH_SIZE) {
    const part = rows.slice(at, at + BATCH_SIZE);
    try {
      const { results } = await send(part.map(toBatchItem));
      const answered = new Set<number>();
      for (const result of results) {
        const row = part[result.index];
        if (!row) continue;
        answered.add(row.line);
        if (result.status === "created") outcome.created.push(row.line);
        else if (result.status === "updated") outcome.updated.push(row.line);
        // "Send it again": not a problem of the line.
        else if (result.errors?.some((e) => e.code === "ERROR_INTERNAL")) outcome.unsent.push(row.line);
        else outcome.refused.set(row.line, result.errors ?? []);
      }
      outcome.unsent.push(...part.filter((row) => !answered.has(row.line)).map((row) => row.line));
    } catch (error) {
      outcome.error = error;
      outcome.unsent.push(...part.map((row) => row.line));
    }
    onProgress(Math.min(at + BATCH_SIZE, rows.length), rows.length);
  }
  return outcome;
}
