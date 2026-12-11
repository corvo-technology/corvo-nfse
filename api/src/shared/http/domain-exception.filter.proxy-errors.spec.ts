import type { ArgumentsHost } from '@nestjs/common';
import {
  CertificateDetachNotAllowedError,
  CertificateInUseError,
  CertificateNotInTenantError,
  CertificateNotUsableError,
  ProxyCertificateNotAllowedError,
  ProxyModeDisabledError,
  ProxyModeInUseError,
  ProxyModeUnavailableError,
} from '@/modules/certificate/domain/proxy-errors';
import { DomainExceptionFilter } from './domain-exception.filter';

jest.mock('@/infra/observability/sentry-reporter', () => ({
  captureUnhandledHttpException: jest.fn(),
}));

function run(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ id: 'r1', method: 'POST', url: '/v1/x' }),
      getResponse: () => ({ status, json }),
    }),
  } as unknown as ArgumentsHost;
  new DomainExceptionFilter().catch(exception, host);
  return { status, json };
}

describe('DomainExceptionFilter: office mode (proxy) errors', () => {
  it.each([
    [new ProxyModeUnavailableError(), 422, 'ERROR_PROXY_MODE_UNAVAILABLE'],
    [new ProxyModeDisabledError(), 422, 'ERROR_PROXY_MODE_DISABLED'],
    [new ProxyModeInUseError(), 409, 'ERROR_PROXY_MODE_IN_USE'],
    [new CertificateInUseError(3), 409, 'ERROR_CERTIFICATE_IN_USE'],
    [new CertificateNotInTenantError(), 422, 'ERROR_CERTIFICATE_NOT_IN_TENANT'],
    [
      new ProxyCertificateNotAllowedError('nfe'),
      422,
      'ERROR_PROXY_CERTIFICATE_NOT_ALLOWED',
    ],
    [new CertificateNotUsableError(), 422, 'ERROR_CERTIFICATE_NOT_ACTIVE'],
    [
      new CertificateDetachNotAllowedError(),
      422,
      'ERROR_CERTIFICATE_DETACH_NOT_ALLOWED',
    ],
  ])('%#: answers %i with its own code %s', (error, httpStatus, code) => {
    const { status, json } = run(error);
    expect(status).toHaveBeenCalledWith(httpStatus);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code }));
  });

  it('CERTIFICATE_IN_USE carries the number of companies', () => {
    const { json } = run(new CertificateInUseError(3));
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ details: { companies: 3 } }),
    );
  });
});
