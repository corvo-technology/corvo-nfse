import type { CertificateUse } from './resolved-certificate';

/**
 * A procuração certificate was asked for something it cannot do (NF-e, NFC-e, SEFAZ cadastro).
 * Local copy until the lane that owns the HTTP error code lands; maps to 422 PROXY_CERTIFICATE_NOT_ALLOWED.
 */
export class ProxyCertificateNotAllowedError extends Error {
  readonly code = 'PROXY_CERTIFICATE_NOT_ALLOWED';
  constructor(readonly use: CertificateUse) {
    super(
      `Certificado de procuração não pode ser usado para ${use}: NF-e e NFC-e exigem o certificado da própria empresa`,
    );
    this.name = 'ProxyCertificateNotAllowedError';
  }
}
