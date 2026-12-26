/* eslint-disable @typescript-eslint/no-unsafe-assignment,@typescript-eslint/no-unsafe-call,@typescript-eslint/no-unsafe-member-access,@typescript-eslint/no-unsafe-argument,@typescript-eslint/no-unsafe-return,@typescript-eslint/no-unnecessary-type-assertion */
import { X509Certificate } from 'node:crypto';
import * as forge from 'node-forge';
import { ICP_BRASIL_CA } from '@/infra/external/nfe/sefaz/certificate-loader';
import { CertificateInvalidError } from '../domain/errors';

const PEM_BLOCK =
  /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const MAX_DEPTH = 8;

function parseAll(pems: string[]): X509Certificate[] {
  return pems.flatMap((pem) => {
    try {
      return [new X509Certificate(pem)];
    } catch {
      return [];
    }
  });
}

let anchors: X509Certificate[] | undefined;
/** Every certificate of the bundled ICP-Brasil chain (roots and authorities) is a trust anchor. */
function trustAnchors(): X509Certificate[] {
  anchors ??= parseAll(ICP_BRASIL_CA.match(PEM_BLOCK) ?? []);
  return anchors;
}

/**
 * The A1 certificate must chain to the ICP-Brasil authorities bundled for the SEFAZ calls, so a
 * self-signed or foreign certificate is refused at upload with a clear message instead of failing
 * later against the government. Intermediates may come from the P12 itself.
 */
export function assertIcpBrasilChain(
  p12Buffer: Buffer,
  password: string,
  trusted: X509Certificate[] = trustAnchors(),
): void {
  let leaf: X509Certificate | undefined;
  let others: X509Certificate[] = [];
  try {
    const p12 = forge.pkcs12.pkcs12FromAsn1(
      forge.asn1.fromDer(p12Buffer.toString('binary')),
      password,
    );
    const keys = [
      ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
        forge.pki.oids.pkcs8ShroudedKeyBag
      ] ?? []),
      ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[
        forge.pki.oids.keyBag
      ] ?? []),
    ];
    const key = keys.find((bag) => bag.key)?.key as any;
    const certs = (
      p12.getBags({ bagType: forge.pki.oids.certBag })[
        forge.pki.oids.certBag
      ] ?? []
    )
      .map((bag) => bag.cert)
      .filter((cert): cert is forge.pki.Certificate => Boolean(cert));
    const own = certs.find((cert) =>
      (cert.publicKey as any)?.n?.equals(key?.n),
    );
    if (own) leaf = new X509Certificate(forge.pki.certificateToPem(own));
    others = parseAll(
      certs
        .filter((cert) => cert !== own)
        .map((cert) => forge.pki.certificateToPem(cert)),
    );
  } catch {
    throw new CertificateInvalidError('could not read the certificate chain');
  }
  if (!leaf)
    throw new CertificateInvalidError('No certificate found in P12 file');

  const isTrusted = (cert: X509Certificate): boolean =>
    trusted.some((anchor) => anchor.fingerprint256 === cert.fingerprint256);
  const pool = [...others, ...trusted];
  let current = leaf;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (isTrusted(current)) return;
    const issuer = pool.find(
      (candidate) =>
        candidate.fingerprint256 !== current.fingerprint256 &&
        current.checkIssued(candidate) &&
        current.verify(candidate.publicKey),
    );
    if (!issuer) break;
    current = issuer;
  }
  throw new CertificateInvalidError(
    'the certificate was not issued by an ICP-Brasil authority (use a real A1 certificate)',
  );
}
