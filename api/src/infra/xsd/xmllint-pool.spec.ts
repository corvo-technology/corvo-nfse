import { XmllintPool, parseXmllintErrors, type XsdJob } from './xmllint-pool';
import {
  closeDpsXsdValidator,
  validateDpsXmlShared,
} from './dps-xsd-validator';

const SCHEMA = `<?xml version="1.0"?>
<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="nota">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="valor" type="xs:positiveInteger"/>
      </xs:sequence>
    </xs:complexType>
  </xs:element>
</xs:schema>`;

const job = (xml: string): XsdJob => ({
  xml: { fileName: 'nota.xml', contents: xml },
  schema: { fileName: 'nota.xsd', contents: SCHEMA },
  preload: [],
});
const valid = '<nota><valor>10</valor></nota>';
const invalid = '<nota><valor>abc</valor></nota>';

describe('XmllintPool', () => {
  let pool: XmllintPool;

  beforeEach(() => {
    pool = new XmllintPool({ size: 2 });
  });
  afterEach(async () => {
    await pool.close();
  });

  it('accepts a valid XML', async () => {
    await expect(pool.validate(job(valid))).resolves.toEqual({
      valid: true,
      violations: [],
    });
  });

  it('rejects an invalid XML with a readable message and the line', async () => {
    const result = await pool.validate(job(invalid));

    expect(result.valid).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.message).toContain('valor');
    expect(result.violations[0]?.message).toContain('positiveInteger');
    expect(result.violations[0]?.line).toBe(1);
  });

  it('reuses the same worker threads for many jobs', async () => {
    for (let i = 0; i < 10; i++) await pool.validate(job(valid));

    expect(pool.workerCount).toBe(1);
  });

  it('does not mix the errors of one job into the next', async () => {
    await pool.validate(job(invalid));

    await expect(pool.validate(job(valid))).resolves.toMatchObject({
      valid: true,
      violations: [],
    });
  });

  it('answers many concurrent calls correctly with a bounded number of workers', async () => {
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        pool.validate(job(i % 3 === 0 ? invalid : valid)),
      ),
    );

    results.forEach((result, i) => expect(result.valid).toBe(i % 3 !== 0));
    expect(pool.workerCount).toBeLessThanOrEqual(2);
  });

  it('recovers when a worker dies: the next call works on a new worker', async () => {
    await pool.validate(job(valid));
    await pool.killWorkersForTest();

    await expect(pool.validate(job(valid))).resolves.toMatchObject({
      valid: true,
    });
    expect(pool.workerCount).toBe(1);
  });

  it('retries once a job that was running when its worker died', async () => {
    await pool.validate(job(valid));
    const running = pool.validate(job(valid));
    await pool.killWorkersForTest();

    await expect(running).resolves.toMatchObject({ valid: true });
  });

  it('fails a job that exceeds the timeout and keeps working afterwards', async () => {
    const short = new XmllintPool({ size: 1, timeoutMs: 1 });
    try {
      await expect(short.validate(job(valid))).rejects.toThrow(/timed out/);
    } finally {
      await short.close();
    }
    await expect(pool.validate(job(valid))).resolves.toMatchObject({
      valid: true,
    });
  });

  it('replaces a worker after its job limit', async () => {
    const small = new XmllintPool({ size: 1, maxJobsPerWorker: 2 });
    try {
      for (let i = 0; i < 5; i++)
        await expect(small.validate(job(valid))).resolves.toMatchObject({
          valid: true,
        });
    } finally {
      await small.close();
    }
  });

  it('fails fast when the queue is full', async () => {
    const tiny = new XmllintPool({ size: 1, maxQueue: 1 });
    try {
      const first = tiny.validate(job(valid));
      const second = tiny.validate(job(valid));
      await expect(tiny.validate(job(valid))).rejects.toThrow(/queue is full/);
      await Promise.all([first, second]);
    } finally {
      await tiny.close();
    }
  });

  it('rejects calls after close', async () => {
    await pool.close();

    await expect(pool.validate(job(valid))).rejects.toThrow(/closed/);
  });
});

describe('parseXmllintErrors', () => {
  it('reads file, line and message and drops the summary lines', () => {
    const output = `nota.xml:1: Schemas validity error : Element 'valor': bad.\nnota.xml fails to validate\n`;

    expect(parseXmllintErrors(output)).toEqual([
      { message: "Schemas validity error : Element 'valor': bad.", line: 1 },
    ]);
  });
});

describe('validateDpsXmlShared', () => {
  afterAll(async () => {
    await closeDpsXsdValidator();
  });

  it('rejects a DPS that breaks the national schema, with readable violations', async () => {
    const result = await validateDpsXmlShared(
      '<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"/>',
    );

    expect(result.valid).toBe(false);
    expect(result.violations.length).toBeGreaterThan(0);
    expect(result.violations[0]?.message).toMatch(/infDPS/);
  });

  it('loads the schemas of both layouts', async () => {
    for (const layout of ['v1.01', 'nt009-r1'] as const)
      await expect(validateDpsXmlShared('<x/>', layout)).resolves.toMatchObject(
        { valid: false },
      );
  });
});
