import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { writeIbptFixture } from '../../testing/ibpt-fixture';

/** `scripts/check-ibpt-tables.mjs` on fixture files only (validade até 2026-12-31). */
const SCRIPT = resolve(
  __dirname,
  '../../../../../../scripts/check-ibpt-tables.mjs',
);

function run(dir: string, today: string) {
  return spawnSync('node', [SCRIPT, '--dir', dir, '--today', today], {
    encoding: 'utf8',
  });
}

describe('scripts/check-ibpt-tables.mjs', () => {
  it('passes when every table is valid for more than 30 days', () => {
    const result = run(writeIbptFixture(), '2026-10-01');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('SP: versão TEST.1');
    expect(result.stdout).not.toContain('PROBLEMA');
  });

  it('fails when a table expires within 30 days', () => {
    const result = run(writeIbptFixture(), '2026-12-15');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('SP: tabela vence em 2026-12-31 (16 dias)');
  });

  it('fails when a table has expired', () => {
    const result = run(writeIbptFixture(), '2027-01-02');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('SP: tabela vencida em 2026-12-31');
  });

  it('fails when there is no table at all', () => {
    const result = run(
      mkdtempSync(resolve(tmpdir(), 'ibpt-check-')),
      '2026-10-01',
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Nenhuma tabela IBPT versionada');
  });
});
