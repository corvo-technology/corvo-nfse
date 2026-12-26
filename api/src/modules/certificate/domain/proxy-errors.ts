import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

/**
 * Errors of the office mode (proxy certificate). Codes have no `ERROR_` prefix, like
 * `NFE_PRODUCTION_DISABLED` and `DPS_NUMBER_BELOW_CURRENT`.
 */

/** The release switch `NFSE_PROXY_MODE_ENABLED` is off: nobody can enter the mode. */
export class ProxyModeUnavailableError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'PROXY_MODE_UNAVAILABLE',
      message: 'O modo escritório ainda não está disponível nesta instalação.',
    });
  }
}

/** The tenant has not turned the office mode on. */
export class ProxyModeDisabledError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'PROXY_MODE_DISABLED',
      message: 'O modo escritório não está ligado neste workspace.',
    });
  }
}

/** The mode cannot be turned off while proxy certificates or companies still use it. */
export class ProxyModeInUseError extends ConflictException {
  constructor(companies?: number) {
    super({
      code: 'PROXY_MODE_IN_USE',
      message:
        'Há certificados de procuração em uso. Desvincule as empresas antes de desligar o modo escritório.',
      ...(companies === undefined ? {} : { details: { companies } }),
    });
  }
}

/** The certificate still serves companies, so it cannot be removed. */
export class CertificateInUseError extends ConflictException {
  constructor(companies: number) {
    super({
      code: 'CERTIFICATE_IN_USE',
      message: 'O certificado ainda é usado por empresas.',
      details: { companies },
    });
  }
}

/** The certificate belongs to another tenant or environment (or to another company). The message names no owner. */
export class CertificateNotInTenantError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'CERTIFICATE_NOT_IN_TENANT',
      message: 'Certificado não encontrado neste workspace e ambiente.',
    });
  }
}

/** A proxy certificate cannot be used for this operation (for example NF-e and NFC-e). */
export class ProxyCertificateNotAllowedError extends UnprocessableEntityException {
  constructor(readonly use?: string) {
    super({
      code: 'PROXY_CERTIFICATE_NOT_ALLOWED',
      message:
        'Um certificado de procuração só emite e consulta NFS-e. Para esta operação a empresa precisa do próprio certificado.',
      ...(use ? { details: { use } } : {}),
    });
  }
}

/** The certificate is revoked, expired or otherwise not active. */
export class CertificateNotUsableError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'CERTIFICATE_NOT_ACTIVE',
      message: 'O certificado não está ativo ou está vencido.',
    });
  }
}

/**
 * `certificateId: null` only turns a company away from an office certificate. The own certificate
 * of the company is removed by its own route, and a company with no certificate has nothing to detach.
 */
export class CertificateDetachNotAllowedError extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'CERTIFICATE_DETACH_NOT_ALLOWED',
      message:
        'Só é possível desvincular a empresa de um certificado do escritório. Para tirar o certificado próprio da empresa, use a remoção de certificado.',
    });
  }
}
