#!/usr/bin/env node
// Confere as tabelas IBPT versionadas em api/src/modules/nfe/infra/ibpt/data (ibpt-<UF>.json.gz).
// Uso: node scripts/check-ibpt-tables.mjs [--dir <pasta>] [--today AAAA-MM-DD] [--days 30] [--mode api|file]
// Modo (variável IBPT_SOURCE_MODE ou --mode): "api" declara que esta instalação busca as taxas na API
// oficial do IBPT (IBPT_API_TOKEN + IBPT_CNPJ no servidor, cache no Postgres). Vazio, ausente ou qualquer
// outro valor = modo por arquivo (self-hosted), o comportamento de sempre.
// Saída: uma linha por tabela e uma por problema; código 0 quando está tudo em dia, 1 quando falta
// tabela, alguma vence em --days dias (padrão 30) ou já venceu. O workflow ibpt-tables.yml abre um
// issue com essa saída.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
const rawMode = (opt('--mode', process.env.IBPT_SOURCE_MODE ?? '') ?? '').trim().toLowerCase();
const toDays = (d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

if (rawMode !== '' && rawMode !== 'api' && rawMode !== 'file')
  console.log(`Aviso: IBPT_SOURCE_MODE="${rawMode}" não reconhecido (use "api" ou "file"); conferindo como modo por arquivo.`);

const files = existsSync(dir)
  ? readdirSync(dir)
      .filter((n) => /^ibpt-[A-Z]{2}\.json\.gz$/.test(n))
      .sort()
  : [];

if (rawMode === 'api') {
  // Modo por API: a emissão busca a taxa na API e guarda no cache, então a ausência de arquivo não é
  // problema, e um arquivo vencido ou perto de vencer também não: o código só usa o arquivo enquanto ele
  // vale; vencido, passa ao cache e à API (o arquivo vencido só serve de último recurso). Por isso aqui
  // os arquivos são apenas listados. A saúde da API e do cache é vigiada em runtime (logs de alerta do
  // cálculo e do refresh diário).
  console.log('Modo por API (IBPT_SOURCE_MODE=api): as taxas vêm da API oficial do IBPT, com cache no banco.');
  console.log('Sem tabelas locais, isso é esperado; a emissão depende de IBPT_API_TOKEN e IBPT_CNPJ no servidor.');
  for (const name of files) {
    const file = JSON.parse(gunzipSync(readFileSync(join(dir, name))).toString('utf8'));
    const left = toDays(file.validTo) - toDays(today);
    console.log(`${file.uf}: tabela local versão ${file.version}, vigência até ${file.validTo} (${left} dias; só informativo no modo por API)`);
  }
  process.exit(0);
}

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
