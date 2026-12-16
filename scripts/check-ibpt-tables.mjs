#!/usr/bin/env node
// Confere as tabelas IBPT versionadas em api/src/modules/nfe/infra/ibpt/data (ibpt-<UF>.json.gz).
// Uso: node scripts/check-ibpt-tables.mjs [--dir <pasta>] [--today AAAA-MM-DD] [--days 30]
// Saída: uma linha por tabela e uma por problema; código 0 quando está tudo em dia, 1 quando falta
// tabela, alguma vence em --days dias (padrão 30) ou já venceu. O workflow ibpt-tables.yml abre um
// issue com essa saída.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(opt('--dir', join(root, 'api/src/modules/nfe/infra/ibpt/data')));
const today = opt('--today', new Date().toISOString().slice(0, 10));
const days = Number(opt('--days', '30'));
const toDays = (d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

const files = readdirSync(dir)
  .filter((n) => /^ibpt-[A-Z]{2}\.json\.gz$/.test(n))
  .sort();
const problems = [];
if (files.length === 0) problems.push('Nenhuma tabela IBPT versionada: NF-e e NFC-e saem sem vTotTrib.');
for (const name of files) {
  const file = JSON.parse(gunzipSync(readFileSync(join(dir, name))).toString('utf8'));
  const left = toDays(file.validTo) - toDays(today);
  console.log(`${file.uf}: versão ${file.version}, vigência até ${file.validTo} (${left} dias)`);
  if (left < 0) problems.push(`${file.uf}: tabela vencida em ${file.validTo}.`);
  else if (left <= days) problems.push(`${file.uf}: tabela vence em ${file.validTo} (${left} dias).`);
}
for (const p of problems) console.log(`PROBLEMA: ${p}`);
process.exit(problems.length === 0 ? 0 : 1);
