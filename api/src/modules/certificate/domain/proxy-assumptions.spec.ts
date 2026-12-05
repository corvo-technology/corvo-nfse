import { isProxyAuthorizationRefusal } from './proxy-assumptions';

describe('isProxyAuthorizationRefusal', () => {
  it('a real Sefin 403 on a proxy certificate is a refusal', () => {
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'proxy',
        httpStatus: 403,
        sefinResponse: true,
      }),
    ).toBe(true);
  });

  it('a 401/403 that is not a parsed Sefin answer (WAF, gateway) is NOT a refusal', () => {
    for (const httpStatus of [401, 403])
      expect(
        isProxyAuthorizationRefusal({
          certificateSource: 'proxy',
          httpStatus,
          sefinResponse: false,
        }),
      ).toBe(false);
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'proxy',
        httpStatus: 403,
      }),
    ).toBe(false);
  });

  it('transient statuses are never a refusal', () => {
    for (const httpStatus of [429, 500, 502, 503, 504])
      expect(
        isProxyAuthorizationRefusal({
          certificateSource: 'proxy',
          httpStatus,
          sefinResponse: true,
        }),
      ).toBe(false);
  });

  it('an E-code whose text mentions procuracao or autorizacao is a refusal', () => {
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'proxy',
        errors: [{ codigo: 'E0999', descricao: 'Procuração não encontrada' }],
      }),
    ).toBe(true);
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'proxy',
        errors: [{ codigo: 'E0123', descricao: 'Emitente não autorizado' }],
      }),
    ).toBe(true);
  });

  it('other E-codes and non-E codes do not count', () => {
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'proxy',
        errors: [{ codigo: 'E0330', descricao: 'Tomador no exterior' }],
      }),
    ).toBe(false);
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'proxy',
        errors: [{ codigo: 'X1', descricao: 'sem procuração' }],
      }),
    ).toBe(false);
  });

  it('never applies to an own certificate', () => {
    expect(
      isProxyAuthorizationRefusal({
        certificateSource: 'own',
        httpStatus: 403,
        sefinResponse: true,
        errors: [{ codigo: 'E0999', descricao: 'sem procuração' }],
      }),
    ).toBe(false);
  });
});
