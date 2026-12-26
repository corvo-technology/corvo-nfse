/* eslint-disable @typescript-eslint/no-unsafe-assignment,@typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-argument */
import { X509Certificate } from 'node:crypto';
import * as forge from 'node-forge';
import { makeTestA1 } from '../../../../test/fixtures/nfe/test-a1';
import { assertIcpBrasilChain } from './icp-chain';

function makeCert(
  name: string,
  signer?: { cert: forge.pki.Certificate; key: forge.pki.PrivateKey },
  isCa = false,
) {
  const pair = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = pair.publicKey;
  cert.serialNumber = String(Math.floor(Math.random() * 1e6) + 1);
  cert.validity.notBefore = new Date('2026-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2030-01-01T00:00:00Z');
  const subject = [{ name: 'commonName', value: name }];
  cert.setSubject(subject);
  cert.setIssuer(signer ? signer.cert.subject.attributes : subject);
  if (isCa) cert.setExtensions([{ name: 'basicConstraints', cA: true }]);
  cert.sign(signer?.key ?? pair.privateKey, forge.md.sha256.create());
  return { cert, key: pair.privateKey };
}

const pfxOf = (
  leaf: ReturnType<typeof makeCert>,
  chain: forge.pki.Certificate[] = [],
) =>
  Buffer.from(
    forge.asn1
      .toDer(
        forge.pkcs12.toPkcs12Asn1(leaf.key, [leaf.cert, ...chain], 'pw', {
          algorithm: '3des',
        }),
      )
      .getBytes(),
    'binary',
  );

const x509 = (cert: forge.pki.Certificate) =>
  new X509Certificate(forge.pki.certificateToPem(cert));

describe('assertIcpBrasilChain', () => {
  it('refuses a self-signed certificate (the bundled ICP-Brasil chain does not know it)', () => {
    const { pfx, password } = makeTestA1({ cnpj: '11222333000181' });
    expect(() => assertIcpBrasilChain(pfx, password)).toThrow(
      /not issued by an ICP-Brasil authority/,
    );
  });

  it('accepts a certificate issued by a trusted authority', () => {
    const root = makeCert('Root', undefined, true);
    const leaf = makeCert('Empresa:11222333000181', root);
    expect(() =>
      assertIcpBrasilChain(pfxOf(leaf), 'pw', [x509(root.cert)]),
    ).not.toThrow();
  });

  it('accepts a leaf whose intermediate comes inside the P12', () => {
    const root = makeCert('Root', undefined, true);
    const middle = makeCert('Middle', root, true);
    const leaf = makeCert('Empresa:11222333000181', middle);
    expect(() =>
      assertIcpBrasilChain(pfxOf(leaf, [middle.cert]), 'pw', [x509(root.cert)]),
    ).not.toThrow();
  });

  it('refuses a certificate that only claims the name of a trusted authority', () => {
    const root = makeCert('Root', undefined, true);
    const impostor = makeCert('Root', undefined, true);
    const leaf = makeCert('Empresa:11222333000181', impostor);
    expect(() =>
      assertIcpBrasilChain(pfxOf(leaf, [impostor.cert]), 'pw', [
        x509(root.cert),
      ]),
    ).toThrow(/not issued by an ICP-Brasil authority/);
  });
});
