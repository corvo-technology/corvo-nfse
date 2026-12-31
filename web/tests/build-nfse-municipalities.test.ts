// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const script = resolve(__dirname, "../scripts/build-nfse-municipalities.mjs");
const dir = mkdtempSync(join(tmpdir(), "municipios-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const columns = ["UF", "NomeMunicipio", "AderenteAmbienteNacional", "AderenteEmissorNacional", "StatusPersonalizado"];
const city = (id: number, nome: string, sigla: string) => ({ id, nome, microrregiao: { mesorregiao: { UF: { sigla } } } });
const ibge = [city(2104552, "Ribeirãozinho do Maranhão", "MA"), city(3550308, "São Paulo", "SP"), city(3509502, "Campinas", "SP")];
const rows = [
  ["SP", "SAO PAULO", "Sim", "Sim", "Ativo operacional"],
  ["SP", "CAMPINAS", "Sim", "Não", "Ativo na plataforma"],
  ["MA", "GOVERNADOR EDISON LOBAO", "Não", "Não", "Em processo de configuração"],
];

let run = 0;
function build(panel: { columns: string[]; rows: string[][] }) {
  const file = (name: string) => join(dir, `${++run}-${name}.json`);
  const [panelFile, ibgeFile, previousFile, out] = [file("panel"), file("ibge"), file("previous"), file("out")];
  writeFileSync(panelFile, JSON.stringify(panel));
  writeFileSync(ibgeFile, JSON.stringify(ibge));
  writeFileSync(previousFile, JSON.stringify({ rows: [[3550308, "São Paulo", "SP", 1, "2025-01-02"]] }));
  execFileSync(process.execPath, [script, "--panel", panelFile, "--ibge", ibgeFile, "--date", "2026-12-31", "--previous", previousFile, "--out", out], { stdio: "pipe" });
  return JSON.parse(readFileSync(out, "utf8"));
}

describe("build-nfse-municipalities --panel", () => {
  it("gives each municipality its status, finds the renamed one and keeps the earlier date", () => {
    const data = build({ columns, rows });
    expect(data.counts).toEqual({ total: 3, emissorNacional: 1, ambienteNacional: 1, naoAtivo: 1 });
    expect(data.source.date).toBe("2026-12-31");
    expect(data.rows).toEqual([
      [2104552, "Ribeirãozinho do Maranhão", "MA", 0, ""],
      [3509502, "Campinas", "SP", 1, ""],
      [3550308, "São Paulo", "SP", 2, "2025-01-02"],
    ]);
  });

  it("refuses a wrong column, an unknown answer, a row without a pair and a missing municipality", () => {
    const wrong = columns.map((column) => (column === "AderenteEmissorNacional" ? "Emissor" : column));
    expect(() => build({ columns: wrong, rows })).toThrow(/Panel column 4 is "Emissor"/);
    expect(() => build({ columns, rows: [["SP", "SAO PAULO", "Sim", "", ""]] })).toThrow(/Panel answer ""/);
    expect(() => build({ columns, rows: [...rows.slice(0, 2), ["MA", "CIDADE QUE NAO EXISTE", "Sim", "Sim", ""]] })).toThrow(/No IBGE municipality for MA\|CIDADE QUE NAO EXISTE/);
    expect(() => build({ columns, rows: rows.slice(0, 2) })).toThrow(/Panel has 2 rows, IBGE has 3/);
    expect(() => build({ columns, rows: [rows[0], rows[0], rows[1]] })).toThrow(/matched twice/);
    expect(existsSync(join(dir, `${run}-out.json`))).toBe(false);
  });
});
