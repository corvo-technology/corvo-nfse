import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { writeIbptFixture } from '../../testing/ibpt-fixture';

/** `api/scripts/verify-build-artifacts.mjs` against a fake `dist/` (it reads `../dist` of its own folder). */
const SCRIPT = resolve(
  __dirname,
  '../../../../../scripts/verify-build-artifacts.mjs',
);

const ASSETS = [
  'main.js',
  'main.worker.js',
  'infra/external/nfe/sefaz/schemas/PL_010h_v1.03/nfe_v4.00.xsd',
  'infra/external/nfe/sefaz/schemas/PL_010h_v1.03/leiauteNFe_v4.00.xsd',
  'infra/external/nfe/sefaz/schemas/PL_010h_v1.03/procNFe_v4.00.xsd',
  'infra/external/nfe/sefaz/certs/icp-brasil-chain.pem',
  'modules/invoice/infra/danfse/assets/LiberationSans-Regular.ttf',
  'modules/invoice/infra/danfse/assets/LiberationSans-Bold.ttf',
];

function fakeBuild(withIbptFile: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'verify-build-'));
  mkdirSync(join(root, 'scripts'));
  copyFileSync(SCRIPT, join(root, 'scripts/verify-build-artifacts.mjs'));
  for (const asset of ASSETS) {
    const path = join(root, 'dist', asset);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'x');
  }
  const ibptDir = join(root, 'dist/modules/nfe/infra/ibpt/data');
  mkdirSync(ibptDir, { recursive: true });
  if (withIbptFile) writeIbptFixture(undefined, ibptDir);
  return root;
}

const run = (root: string) =>
  spawnSync('node', [join(root, 'scripts/verify-build-artifacts.mjs')], {
    encoding: 'utf8',
  });

describe('api/scripts/verify-build-artifacts.mjs (IBPT notice)', () => {
  it('without a local table: neutral, non fatal notice about IBPT_API_TOKEN and IBPT_CNPJ', () => {
    const result = run(fakeBuild(false));
    expect(result.status).toBe(0);
    expect(result.stderr).toContain('no local IBPT table');
    expect(result.stderr).toContain('IBPT_API_TOKEN and IBPT_CNPJ');
    // It must not claim the notes go out without vTotTrib: with the API configured they do not.
    expect(result.stderr).not.toMatch(/will go out without vTotTrib/);
    expect(result.stderr).not.toContain('WARNING');
    expect(result.stdout).toContain('Build artifacts verified successfully.');
  });

  it('with a local table: no IBPT notice at all', () => {
    const result = run(fakeBuild(true));
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('IBPT');
  });
});
