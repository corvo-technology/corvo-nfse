#!/usr/bin/env node
// Rebuilds the IBPT tables ("De Olho no Imposto") that Corvo uses for the approximate taxes of the
// NF-e and NFC-e (Lei 12.741/2012). It reads the official CSVs from LOCAL files (no network) and writes
// one compact file per UF, `ibpt-<UF>.json.gz`, in api/src/modules/nfe/infra/ibpt/data.
//
// Use:  node scripts/update-ibpt.mjs [--out <folder>] [--uf <UF>] <csv> [<csv> ...]
//   - Download the CSV of each UF at https://deolhonoimposto.ibpt.org.br (free registration and token).
//     The file is named like TabelaIBPTaxSP26.2.A.csv; the UF is read from the name, or from --uf
//     when there is a single file with another name.
//   - The CSV has these columns (separator ;): codigo, ex, tipo, descricao, nacionalfederal,
//     importadosfederal, estadual, municipal, vigenciainicio, vigenciafim, chave, versao, fonte.
//   - Only the goods (tipo 0) are kept: a NF-e item is always a NCM.
// The output is always the same for the same input (sorted rows, fixed header), so a rebuild with the
// same CSV leaves no diff.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const UFS = new Set([
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI',
  'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]);
const COLUMNS = [
  'codigo', 'ex', 'tipo', 'descricao', 'nacionalfederal', 'importadosfederal', 'estadual', 'municipal',
  'vigenciainicio', 'vigenciafim', 'chave', 'versao', 'fonte',
];

/** The file is Latin-1 in older downloads and UTF-8 in newer ones. */
export function decodeCsv(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

/** One CSV line with `;` and optional "quoted" fields. */
export function splitLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"') quoted = true;
    else if (char === ';') {
      fields.push(current);
      current = '';
    } else current += char;
  }
  fields.push(current);
  return fields;
}

function isoDate(text, what) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!match) throw new Error(`${what}: data inválida "${text}" (esperado dd/mm/aaaa)`);
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function rate(text, what) {
  const value = Number(text.trim().replace(',', '.'));
  if (!Number.isFinite(value) || value < 0 || value > 100)
    throw new Error(`${what}: alíquota inválida "${text}"`);
  return value.toFixed(2);
}

/** Turns the text of one IBPT CSV into the file of its UF. Throws on anything that does not look right. */
export function buildIbptFile(csvText, uf) {
  if (!UFS.has(uf)) throw new Error(`UF inválida: ${uf}`);
  const lines = csvText.replace(/^﻿/, '').split(/\r?\n/).filter((line) => line.trim() !== '');
  const header = splitLine(lines[0]).map((name) => name.trim().toLowerCase());
  for (const name of COLUMNS)
    if (!header.includes(name)) throw new Error(`Coluna "${name}" não encontrada no CSV do IBPT`);
  const at = Object.fromEntries(COLUMNS.map((name) => [name, header.indexOf(name)]));

  let meta = null;
  const rows = [];
  for (const [index, line] of lines.slice(1).entries()) {
    const where = `linha ${index + 2}`;
    const f = splitLine(line);
    const tipo = f[at.tipo].trim();
    const validFrom = isoDate(f[at.vigenciainicio], where);
    const validTo = isoDate(f[at.vigenciafim], where);
    const version = f[at.versao].trim();
    const source = f[at.fonte].trim();
    const key = `${validFrom}|${validTo}|${version}|${source}`;
    if (meta === null) meta = { key, validFrom, validTo, version, source };
    else if (meta.key !== key)
      throw new Error(`${where}: vigência, versão ou fonte diferente do resto do arquivo`);
    if (tipo !== '0') continue;
    const ncm = f[at.codigo].trim();
    if (!/^\d{8}$/.test(ncm)) throw new Error(`${where}: NCM inválido "${ncm}"`);
    rows.push([
      ncm,
      f[at.ex].trim(),
      tipo,
      f[at.descricao].trim(),
      rate(f[at.nacionalfederal], where),
      rate(f[at.importadosfederal], where),
      rate(f[at.estadual], where),
      rate(f[at.municipal], where),
    ]);
  }
  if (meta === null || rows.length === 0) throw new Error('O CSV não tem nenhum produto (tipo 0)');
  rows.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  return {
    uf,
    version: meta.version,
    source: meta.source,
    validFrom: meta.validFrom,
    validTo: meta.validTo,
    rows,
  };
}

function ufOf(path, flag) {
  if (flag) return flag.toUpperCase();
  const match = /IBPTax([A-Za-z]{2})/.exec(basename(path));
  if (!match) throw new Error(`Não achei a UF no nome de ${basename(path)}: use --uf`);
  return match[1].toUpperCase();
}

function main(argv) {
  let out = resolve(fileURLToPath(new URL('.', import.meta.url)), '../api/src/modules/nfe/infra/ibpt/data');
  let uf = null;
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') out = resolve(argv[++i] ?? '');
    else if (argv[i] === '--uf') uf = argv[++i] ?? null;
    else if (argv[i].startsWith('--')) throw new Error(`Argumento desconhecido: ${argv[i]}`);
    else files.push(argv[i]);
  }
  if (files.length === 0) throw new Error('Uso: node scripts/update-ibpt.mjs [--out pasta] [--uf UF] <csv> [<csv> ...]');
  if (uf && files.length > 1) throw new Error('--uf só vale com um arquivo');
  mkdirSync(out, { recursive: true });
  for (const path of files) {
    const state = ufOf(path, uf);
    const table = buildIbptFile(decodeCsv(readFileSync(path)), state);
    writeFileSync(join(out, `ibpt-${state}.json.gz`), gzipSync(JSON.stringify(table), { level: 9 }));
    console.log(
      `${state}: ${table.rows.length} NCM, versão ${table.version}, vigência ${table.validFrom} a ${table.validTo}`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
