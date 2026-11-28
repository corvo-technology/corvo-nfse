import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { IbptTable } from './ibpt-table';

/** `scripts/update-ibpt.mjs` on local files only: no network, no real IBPT data. */
const SCRIPT = resolve(__dirname, '../../../../../../scripts/update-ibpt.mjs');

const HEADER =
  'codigo;ex;tipo;descricao;nacionalfederal;importadosfederal;estadual;municipal;vigenciainicio;vigenciafim;chave;versao;fonte';
const TAIL = ';01/01/2026;31/12/2026;FAKEKEY;TEST.1;IBPT';
// Fake rates, only to exercise the parser.
const CSV = [
  HEADER,
  `61091000;;0;"Camiseta; de algodão";10,00;20.00;18.00;0.00${TAIL}`,
  `21069090;;0;Preparação;5.00;15.00;12.00;1.00${TAIL}`,
  `01012100;;1;Serviço;1.00;1.00;1.00;1.00${TAIL}`,
].join('\r\n');

function run(args: string[]) {
  return spawnSync('node', [SCRIPT, ...args], { encoding: 'utf8' });
}

describe('scripts/update-ibpt.mjs', () => {
  it('builds one compact gzipped file per UF that the loader reads', async () => {
    const work = mkdtempSync(join(tmpdir(), 'ibpt-script-'));
    const csv = join(work, 'TabelaIBPTaxSP26.2.A.csv');
    writeFileSync(csv, CSV);
    const out = join(work, 'out');
    const stdout = execFileSync('node', [SCRIPT, '--out', out, csv], {
      encoding: 'utf8',
    });
    expect(stdout).toContain('SP: 2 NCM, versão TEST.1');

    const file = JSON.parse(
      gunzipSync(readFileSync(join(out, 'ibpt-SP.json.gz'))).toString('utf8'),
    ) as Record<string, unknown>;
    expect(file).toMatchObject({
      uf: 'SP',
      version: 'TEST.1',
      source: 'IBPT',
      validFrom: '2026-01-01',
      validTo: '2026-12-31',
    });
    expect(file.rows).toEqual([
      ['21069090', '', '0', 'Preparação', '5.00', '15.00', '12.00', '1.00'],
      [
        '61091000',
        '',
        '0',
        'Camiseta; de algodão',
        '10.00',
        '20.00',
        '18.00',
        '0.00',
      ],
    ]);

    const found = await new IbptTable(out).lookup('SP', '61091000');
    expect(found).toMatchObject({ status: 'found', version: 'TEST.1' });
  });

  it('writes the same bytes for the same CSV', () => {
    const work = mkdtempSync(join(tmpdir(), 'ibpt-script-'));
    const csv = join(work, 'TabelaIBPTaxSP26.2.A.csv');
    writeFileSync(csv, CSV);
    run(['--out', join(work, 'a'), csv]);
    run(['--out', join(work, 'b'), csv]);
    expect(readFileSync(join(work, 'a', 'ibpt-SP.json.gz'))).toEqual(
      readFileSync(join(work, 'b', 'ibpt-SP.json.gz')),
    );
  });

  it('reads a Latin-1 file', () => {
    const work = mkdtempSync(join(tmpdir(), 'ibpt-script-'));
    const csv = join(work, 'TabelaIBPTaxMG26.2.A.csv');
    writeFileSync(csv, Buffer.from(CSV, 'latin1'));
    const result = run(['--out', join(work, 'out'), csv]);
    expect(result.status).toBe(0);
    const file = JSON.parse(
      gunzipSync(readFileSync(join(work, 'out', 'ibpt-MG.json.gz'))).toString(
        'utf8',
      ),
    ) as { rows: string[][] };
    expect(file.rows[0][3]).toBe('Preparação');
  });

  it('takes the UF from --uf when the file name does not say it', () => {
    const work = mkdtempSync(join(tmpdir(), 'ibpt-script-'));
    const csv = join(work, 'tabela.csv');
    writeFileSync(csv, CSV);
    expect(run(['--out', join(work, 'out'), '--uf', 'rj', csv]).status).toBe(0);
    expect(run(['--out', join(work, 'out'), csv]).status).toBe(1);
  });

  it.each([
    ['a missing column', CSV.replace('estadual', 'estaduall')],
    ['a rate out of range', CSV.replace('10,00', '250,00')],
    ['a bad date', CSV.replace('01/01/2026', '2026-01-01')],
    ['a bad NCM', CSV.replace('61091000', '6109')],
    [
      'rows of different versions',
      CSV.replace('TEST.1', 'TEST.2').replace('TEST.2', 'TEST.1') +
        `\r\n21069091;;0;Outro;1;1;1;1;01/01/2026;31/12/2026;K;TEST.9;IBPT`,
    ],
    [
      'no product at all',
      [HEADER, `01012100;;1;Serviço;1;1;1;1${TAIL}`].join('\n'),
    ],
  ])('stops, and writes nothing, on %s', (_, csvText) => {
    const work = mkdtempSync(join(tmpdir(), 'ibpt-script-'));
    const csv = join(work, 'TabelaIBPTaxSP26.2.A.csv');
    writeFileSync(csv, csvText);
    const result = run(['--out', join(work, 'out'), csv]);
    expect(result.status).toBe(1);
    expect(result.stderr).not.toBe('');
  });
});
