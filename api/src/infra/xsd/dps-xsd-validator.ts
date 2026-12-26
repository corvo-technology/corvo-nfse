import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { XsdViolation } from 'open-nfse';
import { XmllintPool, type XsdJobResult } from './xmllint-pool';

export type DpsXsdLayout = 'v1.01' | 'nt009-r1';

export interface DpsXsdResult {
  readonly valid: boolean;
  readonly violations: readonly XsdViolation[];
}

/** Folder of the SDK's schemas for each DPS layout (the same ones its bundled copy is built from). */
const LAYOUT_DIRECTORY: Record<DpsXsdLayout, string> = {
  'v1.01': '1.01',
  'nt009-r1': '1.02-20261208',
};
/** Official package v1.02 names its files `*_v1.02.xsd`; the v1.01 one `*_v1.01.xsd`. */
const DPS_SCHEMA_FILE: Record<DpsXsdLayout, string> = {
  'v1.01': 'DPS_v1.01.xsd',
  'nt009-r1': 'DPS_v1.02.xsd',
};

interface SchemaFile {
  readonly fileName: string;
  readonly contents: string;
}

const schemaCache = new Map<DpsXsdLayout, readonly SchemaFile[]>();

/** The XSDs are read from disk once per layout. */
function schemasFor(layout: DpsXsdLayout): readonly SchemaFile[] {
  const cached = schemaCache.get(layout);
  if (cached) return cached;
  const directory = join(
    dirname(require.resolve('open-nfse/package.json')),
    'schemas',
    LAYOUT_DIRECTORY[layout],
  );
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.xsd'))
    .map((fileName) => ({
      fileName,
      contents: readFileSync(join(directory, fileName), 'utf-8'),
    }));
  schemaCache.set(layout, files);
  return files;
}

let sharedPool: XmllintPool | undefined;

function pool(): XmllintPool {
  sharedPool ??= new XmllintPool({
    size: Number(process.env.XSD_WORKERS) || undefined,
  });
  return sharedPool;
}

/** Stops the shared validator threads (tests and shutdown). */
export async function closeDpsXsdValidator(): Promise<void> {
  const current = sharedPool;
  sharedPool = undefined;
  await current?.close();
}

/**
 * Checks a DPS against the national XSD. Same answer as the SDK's `validateDpsXml` with
 * `throwOnInvalid: false`, but on long-lived worker threads: no new thread and no WebAssembly
 * compile per note.
 */
export async function validateDpsXmlShared(
  xml: string,
  layout: DpsXsdLayout = 'v1.01',
  xsdPool: XmllintPool = pool(),
): Promise<DpsXsdResult> {
  const files = schemasFor(layout);
  const mainFile = DPS_SCHEMA_FILE[layout];
  const main = files.find((file) => file.fileName === mainFile);
  if (!main) throw new Error(`Schema ${mainFile} is missing for ${layout}`);
  const result: XsdJobResult = await xsdPool.validate({
    xml: { fileName: 'dps.xml', contents: xml },
    schema: main,
    preload: files.filter((file) => file !== main),
  });
  return {
    valid: result.valid,
    violations: result.violations.map((violation) => ({
      message: violation.message || 'violação desconhecida',
      ...(violation.line === undefined ? {} : { line: violation.line }),
    })),
  };
}
