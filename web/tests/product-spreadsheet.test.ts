// @vitest-environment jsdom
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readLines, templateCsv, MissingNameColumnError } from "@/lib/product-import";
import { parseCsv, readSpreadsheet } from "@/lib/spreadsheet";

/** A minimal zip: deflated entries and their central directory. */
function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(content)); const id = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(id.length, 26);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(id.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, id, data); central.push(entry, id); offset += 30 + id.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const inline = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const xlsx = (sheetData: string) => zip({
  "xl/workbook.xml": `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="P" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  "xl/sharedStrings.xml": `<sst ${NS}><si><t>Nome</t></si><si><r><t>Caneca </t></r><r><t>azul</t></r></si></sst>`,
  "xl/worksheets/sheet1.xml": `<worksheet ${NS}><sheetData>${sheetData}</sheetData></worksheet>`,
});

describe("CSV", () => {
  it("reads quoted fields, keeps the line numbers and skips blank lines", () => {
    const rows = parseCsv('Nome;Preço\r\n"Caneca; 300 ml";"1.234,50"\r\n\r\n"Com ""aspas""\ne quebra";2\r\nBolsa;3');
    expect(rows.map((r) => r.line)).toEqual([1, 2, 4, 6]);
    expect(rows[1].cells.map((c) => c.text)).toEqual(["Caneca; 300 ml", "1.234,50"]);
    expect(rows[2].cells[0].text).toBe('Com "aspas"\ne quebra');
  });

  it("reads a Windows-1252 file with commas", async () => {
    const bytes = new Uint8Array(Buffer.from("Nome,Código\nPôster,P-1\n", "latin1"));
    const [line] = readLines(await readSpreadsheet(new File([bytes], "p.csv")));
    expect(line.values).toMatchObject({ description: "Pôster", code: "P-1" });
  });

  it("refuses other types, an empty sheet, more than 2,000 rows and a sheet without a name column", async () => {
    await expect(readSpreadsheet(new File(["x"], "p.pdf"))).rejects.toMatchObject({ code: "type" });
    await expect(readSpreadsheet(new File(["Nome\n"], "p.csv"))).rejects.toMatchObject({ code: "empty" });
    await expect(readSpreadsheet(new File([`Nome\n${"a\n".repeat(2001)}`], "p.csv"))).rejects.toMatchObject({ code: "tooMany" });
    expect(await readSpreadsheet(new File([`Nome\n${"a\n".repeat(2000)}`], "p.csv"))).toHaveLength(2001);
    expect(() => readLines(parseCsv("Código;Preço\n1;2"))).toThrow(MissingNameColumnError);
  });

  it("ignores the untouched example row of the template", () => {
    expect(() => readLines(parseCsv(templateCsv("pt").slice(1)))).toThrow();
    const lines = readLines(parseCsv(`${templateCsv("pt").slice(1)}Bolsa;B-1;9,90`));
    expect(lines.map((l) => l.values.description)).toEqual(["Bolsa"]);
  });
});

describe("Excel", () => {
  it("reads shared, inline and number cells, restoring the zero Excel drops", async () => {
    const sheet = `<row r="1"><c r="A1" t="s"><v>0</v></c>${inline("B1", "Preço")}${inline("C1", "NCM")}${inline("D1", "CFOP")}</row>`
      + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>39.900000000000006</v></c><c r="C3"><v>7031019</v></c></row>';
    const [line] = readLines(await readSpreadsheet(new File([xlsx(sheet)], "p.xlsx")));
    expect(line).toMatchObject({ line: 3, values: { description: "Caneca azul", unitPrice: "39,9", ncm: "07031019", cfop: "" } });
  });

  it("refuses a file that is not a spreadsheet", async () => {
    await expect(readSpreadsheet(new File(["Nome\na"], "p.xlsx"))).rejects.toMatchObject({ code: "unreadable" });
    await expect(readSpreadsheet(new File([zip({ "a.txt": "a" })], "p.xlsx"))).rejects.toMatchObject({ code: "unreadable" });
  });
});
