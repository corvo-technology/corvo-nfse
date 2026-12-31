/**
 * Reads a CSV or .xlsx file in the browser, without a library: the zip is opened with
 * `DecompressionStream` and the XML with `DOMParser`. Only what the first sheet holds is read, and
 * formulas are never evaluated (the value Excel cached is used).
 */
export interface SheetCell { text: string; /** Set when Excel kept the cell as a number. */ number?: number }
export interface SheetRow { line: number; cells: SheetCell[] }
export type SpreadsheetErrorCode = "type" | "tooLarge" | "unreadable" | "empty" | "tooMany";
export class SpreadsheetError extends Error {
  constructor(public code: SpreadsheetErrorCode) { super(code); this.name = "SpreadsheetError"; }
}

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ROWS = 2000;
const MAX_UNZIPPED_BYTES = 50 * 1024 * 1024;
const MAX_COLUMNS = 100;

/** Excel in Brazil saves UTF-8, "Unicode text" (UTF-16) or Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  return [";", "\t", ","].reduce((best, d) => (first.split(d).length > first.split(best).length ? d : best));
}

/** Quoted fields, doubled quotes and line breaks inside quotes. Blank lines are skipped. */
export function parseCsv(text: string): SheetRow[] {
  const delimiter = detectDelimiter(text);
  const rows: SheetRow[] = [];
  let cells: string[] = []; let field = ""; let quoted = false; let line = 1; let start = 1;
  const endRow = () => {
    cells.push(field);
    if (cells.some((cell) => cell.trim() !== "")) {
      rows.push({ line: start, cells: cells.slice(0, MAX_COLUMNS).map((cell) => ({ text: cell.trim() })) });
      if (rows.length > MAX_ROWS + 1) throw new SpreadsheetError("tooMany");
    }
    cells = []; field = "";
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\n") line++;
    if (quoted) {
      if (char !== '"') field += char;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === delimiter) { cells.push(field); field = ""; }
    else if (char === "\n") { endRow(); start = line; }
    else if (char !== "\r") field += char;
  }
  endRow();
  return rows;
}

/** Inflates one entry, stopping as soon as it unpacks to more than `limit` bytes (zip bomb). */
async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const source = new ReadableStream<BufferSource>({ start(controller) { controller.enqueue(new Uint8Array(data)); controller.close(); } });
  const reader = source.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { void reader.cancel(); throw new SpreadsheetError("tooLarge"); }
    chunks.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

/** The entries of a zip, read on demand. ZIP64 and encrypted files are refused. */
function openZip(bytes: Uint8Array): (name: string) => Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new SpreadsheetError("unreadable");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map<string, { method: number; size: number; local: number; flags: number }>();
  for (let i = 0; i < count && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; i++) {
    const nameLength = view.getUint16(at + 28, true);
    entries.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)), { flags: view.getUint16(at + 8, true), method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), local: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  let budget = MAX_UNZIPPED_BYTES;
  return async (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.flags & 1 || (entry.method !== 0 && entry.method !== 8) || entry.local + 30 > bytes.length) throw new SpreadsheetError("unreadable");
    const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
    if (start + entry.size > bytes.length) throw new SpreadsheetError("unreadable");
    const data = bytes.subarray(start, start + entry.size);
    const out = entry.method === 0 ? data : await inflate(data, budget);
    budget -= out.length;
    if (budget < 0) throw new SpreadsheetError("tooLarge");
    return new TextDecoder().decode(out);
  };
}

function xml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new SpreadsheetError("unreadable");
  return doc;
}
const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS("*", name));
/** The text of a shared or inline string: its runs joined, without the phonetic hints. */
const richText = (node: Element) => all(node, "t").filter((t) => t.parentElement?.localName !== "rPh").map((t) => t.textContent ?? "").join("");

/** "C7" is the third column. */
function columnIndex(ref: string): number {
  let index = 0;
  for (const char of ref.replace(/\d+$/, "")) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

export async function parseXlsx(bytes: Uint8Array): Promise<SheetRow[]> {
  const read = openZip(bytes);
  const workbook = await read("xl/workbook.xml");
  const relations = await read("xl/_rels/workbook.xml.rels");
  if (!workbook || !relations) throw new SpreadsheetError("unreadable");
  const sheetId = all(xml(workbook), "sheet")[0]?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
  const target = all(xml(relations), "Relationship").find((r) => r.getAttribute("Id") === sheetId)?.getAttribute("Target");
  const sheet = target ? await read(target.startsWith("/") ? target.slice(1) : `xl/${target}`) : null;
  if (!sheet) throw new SpreadsheetError("unreadable");
  const stringsXml = await read("xl/sharedStrings.xml");
  const strings = stringsXml ? all(xml(stringsXml), "si").map(richText) : [];

  const rows: SheetRow[] = [];
  let previous = 0;
  for (const row of all(xml(sheet), "row")) {
    const line = Number(row.getAttribute("r")) || previous + 1;
    previous = line;
    const cells: SheetCell[] = [];
    let next = 0;
    for (const cell of all(row, "c")) {
      const ref = cell.getAttribute("r");
      const column = ref ? columnIndex(ref) : next;
      next = column + 1;
      if (column < 0 || column >= MAX_COLUMNS) continue;
      const type = cell.getAttribute("t");
      const value = all(cell, "v")[0]?.textContent ?? "";
      if (type === "s") cells[column] = { text: (strings[Number(value)] ?? "").trim() };
      else if (type === "inlineStr") cells[column] = { text: richText(cell).trim() };
      else if (type === "str" || type === "b" || type === "d") cells[column] = { text: value.trim() };
      else if (type !== "e" && value !== "" && Number.isFinite(Number(value))) {
        // Drops the binary noise of calculated values (110.00000000000001).
        const number = Number(Number(value).toPrecision(15));
        cells[column] = { text: String(number), number };
      }
    }
    if (!cells.some((cell) => cell?.text)) continue;
    rows.push({ line, cells: Array.from({ length: cells.length }, (_, i) => cells[i] ?? { text: "" }) });
    if (rows.length > MAX_ROWS + 1) throw new SpreadsheetError("tooMany");
  }
  return rows;
}

/** The rows of the file, the header first. */
export async function readSpreadsheet(file: File): Promise<SheetRow[]> {
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new SpreadsheetError("type");
  if (file.size > MAX_FILE_BYTES) throw new SpreadsheetError("tooLarge");
  const bytes = new Uint8Array(await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new SpreadsheetError("unreadable"));
    reader.readAsArrayBuffer(file);
  }));
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const xlsx = /\.xlsx$/i.test(file.name);
  if (xlsx !== zipped) throw new SpreadsheetError("unreadable");
  let rows: SheetRow[];
  try { rows = xlsx ? await parseXlsx(bytes) : parseCsv(decodeText(bytes)); }
  catch (error) { throw error instanceof SpreadsheetError ? error : new SpreadsheetError("unreadable"); }
  if (rows.length < 2) throw new SpreadsheetError("empty");
  return rows;
}
