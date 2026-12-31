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

/** `mode` is the value of `IBPT_SOURCE_MODE` (the workflow passes `vars.IBPT_SOURCE_MODE`, empty when unset). */
function run(dir: string, today: string, mode?: string) {
  const env = { ...process.env };
  delete env.IBPT_SOURCE_MODE;
  if (mode !== undefined) env.IBPT_SOURCE_MODE = mode;
  return spawnSync('node', [SCRIPT, '--dir', dir, '--today', today], {
    encoding: 'utf8',
    env,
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

  describe('IBPT_SOURCE_MODE=api', () => {
    const empty = () => mkdtempSync(resolve(tmpdir(), 'ibpt-check-'));

    it('passes without any local table and does not say the notes go out without vTotTrib', () => {
      const result = run(empty(), '2026-10-01', 'api');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Modo por API');
      expect(result.stdout).toContain('IBPT_API_TOKEN e IBPT_CNPJ');
      expect(result.stdout).not.toContain('PROBLEMA');
      expect(result.stdout).not.toContain('sem vTotTrib');
    });

    it('does not alert about local tables that are expiring or expired (the code skips them for the API)', () => {
      for (const today of ['2026-12-15', '2027-01-02']) {
        const result = run(writeIbptFixture(), today, 'api');
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('SP: tabela local versão TEST.1');
        expect(result.stdout).not.toContain('PROBLEMA');
      }
    });

    it('accepts the value in any case and with spaces', () => {
      expect(run(empty(), '2026-10-01', ' API ').status).toBe(0);
    });
  });

  describe('file mode stays the default', () => {
    it.each([
      ['empty (variable not declared)', ''],
      ['file', 'file'],
    ])(
      'IBPT_SOURCE_MODE %s: still alerts when a table is missing',
      (_label, mode) => {
        const result = run(
          mkdtempSync(resolve(tmpdir(), 'ibpt-check-')),
          '2026-10-01',
          mode,
        );
        expect(result.status).toBe(1);
        expect(result.stdout).toContain('Nenhuma tabela IBPT versionada');
      },
    );

    it('still alerts about a table expiring within 30 days', () => {
      const result = run(writeIbptFixture(), '2026-12-15', '');
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('SP: tabela vence em 2026-12-31');
    });

    it('an unknown value falls back to file mode and says so', () => {
      const result = run(
        mkdtempSync(resolve(tmpdir(), 'ibpt-check-')),
        '2026-10-01',
        'apii',
      );
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('não reconhecido');
    });
  });
});
