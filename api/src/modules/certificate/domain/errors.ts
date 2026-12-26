import { ConflictException } from '@nestjs/common';

export class CertificateNotFoundError extends Error {
  constructor(certId: string) {
    super(`Certificate not found: ${certId}`);
    this.name = 'CertificateNotFoundError';
  }
}

/** The company has no active A1 certificate. Same code and status as CertificateNotFoundError; the message names no id. */
export const ACTIVE_CERTIFICATE_MISSING_MESSAGE =
  'A empresa ainda não tem certificado digital A1 ativo. Envie o certificado (certificate_upload ou no painel) antes de emitir, inclusive no ambiente de teste.';

export class ActiveCertificateMissingError extends CertificateNotFoundError {
  constructor() {
    super('active');
    this.message = ACTIVE_CERTIFICATE_MISSING_MESSAGE;
    this.name = 'ActiveCertificateMissingError';
  }
}

export class CertificateInvalidError extends Error {
  constructor(reason: string) {
    super(`Certificate is invalid: ${reason}`);
    this.name = 'CertificateInvalidError';
  }
}

export class CertificateExpiredError extends Error {
  public readonly validUntil: Date;

  constructor(validUntil: Date) {
    super(`Certificate expired on ${validUntil.toISOString()}`);
    this.name = 'CertificateExpiredError';
    this.validUntil = validUntil;
  }
}

export class CertificateTaxIdMismatchError extends Error {
  /** Public company data, safe to show so the user can see what was compared. */
  readonly safeDetails?: { certificateTaxId: string; companyTaxId: string };

  constructor(certificateTaxId?: string, companyTaxId?: string) {
    super('Certificate CNPJ does not match company tax ID');
    this.name = 'CertificateTaxIdMismatchError';
    if (certificateTaxId && companyTaxId) {
      this.safeDetails = { certificateTaxId, companyTaxId };
    }
  }
}

/** The tenant already has this proxy certificate file (same fingerprint) in this environment. */
export class ProxyCertificateAlreadyExistsError extends ConflictException {
  constructor() {
    super({
      code: 'CERTIFICATE_ALREADY_EXISTS',
      message: 'Este certificado de procuração já está cadastrado.',
    });
    this.name = 'ProxyCertificateAlreadyExistsError';
  }
}
