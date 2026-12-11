/* eslint-disable @typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-argument */
import * as forge from 'node-forge';
import { CertificateParserService } from '../domain/certificate-parser.service';
import type { CertificateHolder } from '../domain/certificate';
import { CertificateEncryptor } from '../infra/aes-encryptor';
import {
  runHolderBackfill,
  type HolderBackfillStore,
  type StoredCertificate,
} from './certificate-holder-backfill';

const PASSWORD = 'senha-de-teste';
const CPF = '52998224725';
const CNPJ = '11222333000181';

function otherName(oid: string, value: string) {
  return forge.asn1.create(forge.asn1.Class.CONTEXT_SPECIFIC, 0, true, [
    forge.asn1.create(
      forge.asn1.Class.UNIVERSAL,
      forge.asn1.Type.OID,
      false,
      forge.asn1.oidToDer(oid).getBytes(),
    ),
    forge.asn1.create(forge.asn1.Class.CONTEXT_SPECIFIC, 0, true, [
      forge.asn1.create(
        forge.asn1.Class.UNIVERSAL,
        forge.asn1.Type.PRINTABLESTRING,
        false,
        value,
      ),
    ]),
  ]);
}

function pfx(commonName: string, oid: string, value: string): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
  cert.setSubject([{ name: 'commonName', value: commonName }]);
  cert.setIssuer([{ name: 'commonName', value: 'AC Teste' }]);
  cert.setExtensions([
    {
      id: '2.5.29.17',
      critical: false,
      value: forge.asn1
        .toDer(
          forge.asn1.create(
            forge.asn1.Class.UNIVERSAL,
            forge.asn1.Type.SEQUENCE,
            true,
            [otherName(oid, value)],
          ),
        )
        .getBytes(),
    } as never,
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return Buffer.from(
    forge.asn1
      .toDer(
        forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], PASSWORD, {
          algorithm: '3des',
        }),
      )
      .getBytes(),
    'binary',
  );
}

describe('runHolderBackfill', () => {
  const encryptor = new CertificateEncryptor();
  const unknown: CertificateHolder = { taxId: null, kind: 'unknown', name: '' };
  let rows: StoredCertificate[];
  let updates: Array<{ id: string; holder: CertificateHolder }>;
  let store: HolderBackfillStore;
  let written = true;
  const logs: string[] = [];

  const stored = async (
    id: string,
    clear: Buffer,
    holder: CertificateHolder,
  ): Promise<StoredCertificate> => ({
    id,
    tenantId: '00000000-0000-4000-8000-000000000001',
    holder,
    ...(await encryptor.encrypt(clear)),
  });
  const bundle = (file: Buffer) =>
    Buffer.from(
      JSON.stringify({
        version: 2,
        pfx: file.toString('base64'),
        password: PASSWORD,
      }),
    );

  beforeAll(() => {
    process.env.NFSE_MASTER_KEY = 'chave-mestra-de-teste';
  });

  beforeEach(async () => {
    logs.length = 0;
    written = true;
    updates = [];
    rows = [
      // An e-CPF stored as "unknown" by the migration: the backfill fixes it.
      await stored(
        '00000000-0000-4000-8000-0000000000a1',
        bundle(pfx('FULANO TESTE:' + CPF, '2.16.76.1.3.1', '01011990' + CPF)),
        unknown,
      ),
      // An e-CNPJ already right: nothing to do.
      await stored(
        '00000000-0000-4000-8000-0000000000a2',
        bundle(pfx('EMPRESA TESTE:' + CNPJ, '2.16.76.1.3.3', CNPJ)),
        { taxId: CNPJ, kind: 'cnpj', name: 'EMPRESA TESTE' },
      ),
      // A legacy bundle with no stored password cannot be read.
      await stored(
        '00000000-0000-4000-8000-0000000000a3',
        Buffer.from([0x30, 0x82, 0x01, 0x00]),
        unknown,
      ),
    ];
    store = {
      listPage: (afterId, limit) =>
        Promise.resolve(rows.filter((r) => r.id > afterId).slice(0, limit)),
      updateHolder: (id, _tenantId, holder) => {
        updates.push({ id, holder });
        return Promise.resolve(written);
      },
    };
  });

  const run = (apply: boolean) =>
    runHolderBackfill(
      { apply },
      {
        store,
        encryptor,
        parser: new CertificateParserService(),
        log: (line) => logs.push(line),
      },
    );

  it('a dry run changes nothing and reports the counts', async () => {
    await expect(run(false)).resolves.toEqual({
      scanned: 3,
      changed: 1,
      unreadable: 1,
      failed: 0,
    });
    expect(updates).toEqual([]);
  });

  it('apply fixes an e-CPF certificate from unknown to cpf', async () => {
    await run(true);
    expect(updates).toEqual([
      {
        id: '00000000-0000-4000-8000-0000000000a1',
        holder: { taxId: CPF, kind: 'cpf', name: 'FULANO TESTE' },
      },
    ]);
  });

  it('a write that touched no row counts as a failure and is not logged as updated', async () => {
    written = false;
    await expect(run(true)).resolves.toMatchObject({ changed: 1, failed: 1 });
    expect(logs.join('\n')).not.toMatch(/\bupdated\b/);
    expect(logs.join('\n')).toContain('failed');
  });

  it('only ever writes the holder: the store has no way to change purpose', async () => {
    await run(true);
    expect(Object.keys(store).sort()).toEqual(['listPage', 'updateHolder']);
  });

  it('logs counts and internal ids only, never a tax id or name', async () => {
    await run(true);
    const output = logs.join('\n');
    expect(output).toContain('00000000-0000-4000-8000-0000000000a1');
    for (const secret of [CPF, CNPJ, 'FULANO', 'EMPRESA', PASSWORD])
      expect(output).not.toContain(secret);
  });
});
