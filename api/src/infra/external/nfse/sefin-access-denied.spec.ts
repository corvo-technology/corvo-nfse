import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  ForbiddenError,
  HttpStatusError,
  NfseClient,
  NotFoundError,
} from 'open-nfse';
import {
  buildSentryOptions,
  resolveSentryConfig,
  sanitizeSentryEvent,
} from '@/infra/observability/sentry-config';
import { OpenNfseProvider } from './open-nfse.provider';
import type { IIssuePayload, ICancelPayload } from './nfse-fiscal-provider';

const SEFIN_MESSAGE =
  'Acesso negado pela Sefin (HTTP 403). A causa não foi informada pelo Emissor Nacional.';
const CNPJ = '11222333000181';
const SECRETS = [
  CNPJ,
  '11.222.333/0001-81',
  'FAKECERTDATA',
  'fake-token-value',
  'fake-password-value',
  'fake-bearer-value',
  'crumb-secret',
];
const dirty =
  `<html><title>403 - Forbidden</title><body>IIS fake denial ${CNPJ} 11.222.333/0001-81\n` +
  '-----BEGIN CERTIFICATE-----\nFAKECERTDATA\n-----END CERTIFICATE-----\n' +
  'token=fake-token-value password=fake-password-value\n' +
  'Authorization: Bearer fake-bearer-value</body></html>';

let events: Sentry.ErrorEvent[] = [];
let logs: unknown[][] = [];

const dump = (value: unknown) => JSON.stringify(value) ?? '';

beforeAll(() => {
  Sentry.init({
    ...buildSentryOptions(
      resolveSentryConfig({
        SENTRY_ENABLED: 'true',
        SENTRY_DSN: 'https://public@example.invalid/1',
      }),
    ),
    defaultIntegrations: false,
    integrations: [],
    transport: () => ({
      send: (envelope) => {
        for (const [header, payload] of envelope[1])
          if (header.type === 'event')
            events.push(payload as Sentry.ErrorEvent);
        return Promise.resolve({ statusCode: 200 });
      },
      flush: () => Promise.resolve(true),
    }),
  });
});

beforeEach(() => {
  events = [];
  logs = [];
  jest.spyOn(Logger.prototype, 'warn').mockImplementation((...args) => {
    logs.push(args);
  });
});

afterEach(async () => {
  await Sentry.flush(1000);
  jest.restoreAllMocks();
});

afterAll(async () => {
  await Sentry.close(1000);
});

function provider(config: Record<string, string> = {}, limiter?: object) {
  return new OpenNfseProvider(
    {} as never,
    { get: (key: string) => config[key] } as never,
    undefined,
    limiter as never,
  );
}

function withStore(p: OpenNfseProvider, pending: unknown[]) {
  const store = {
    save: jest.fn(),
    list: jest.fn().mockResolvedValue(pending),
    delete: jest.fn(),
  };
  jest.spyOn(p as never, 'store').mockReturnValue(store as never);
  return store;
}

const credentials = (environment: 'test' | 'live') =>
  ({
    environment,
    pfxBuffer: Buffer.from('FAKEPFX'),
    p12Password: 'fake-pfx-password',
  }) as IIssuePayload;

const diagnostics = () =>
  logs
    .flat()
    .filter(
      (x): x is Record<string, unknown> =>
        !!x &&
        typeof x === 'object' &&
        'event' in x &&
        String(x.event).endsWith('_access_denied'),
    );

async function flushed() {
  await Sentry.flush(1000);
}

function expectClean() {
  const all = dump({ logs, events });
  for (const secret of [...SECRETS, 'FAKEPFX', 'fake-pfx-password'])
    expect(all).not.toContain(secret);
  expect(all).not.toContain('-----BEGIN');
}

describe('403 diagnostics', () => {
  const jsonBody = JSON.stringify({
    codigo: 'E403',
    mensagem: 'IIS fake denial',
    cnpj: Number(CNPJ),
    detalhe: `emitente 11.222.333/0001-81 ${CNPJ}`,
    p12Password: 'fake-password-value',
    credentials: { token: 'fake-token-value' },
    certificado:
      '-----BEGIN CERTIFICATE-----\nFAKECERTDATA\n-----END CERTIFICATE-----',
    cabecalho: 'Authorization: Bearer fake-bearer-value',
  });

  it.each([
    ['html', 'test', dirty, 'sefin.producaorestrita.nfse.gov.br', 'restricted'],
    ['html', 'live', dirty, 'sefin.nfse.gov.br', 'production'],
    [
      'json',
      'test',
      jsonBody,
      'sefin.producaorestrita.nfse.gov.br',
      'restricted',
    ],
    ['json', 'live', jsonBody, 'sefin.nfse.gov.br', 'production'],
  ] as const)(
    'logs and sends a returned emission 403 (%s body, %s)',
    async (kind, environment, body, host, sefinEnvironment) => {
      const p = provider();
      withStore(p, [{ kind: 'emission', id: 'e', idDps: 'x', attempts: 0 }]);
      jest
        .spyOn(NfseClient.prototype, 'fetchDpsStatus')
        .mockRejectedValue(new NotFoundError('nada'));
      const error = new ForbiddenError(body);
      jest
        .spyOn(NfseClient.prototype, 'replayPendingEvents')
        .mockResolvedValue([
          { id: 'e', status: 'failed_permanent', error },
        ] as never);
      Sentry.addBreadcrumb({
        category: 'http',
        message: 'crumb-secret',
        data: { url: `https://x.invalid/?token=fake-token-value&c=${CNPJ}` },
      });
      Sentry.addBreadcrumb({
        category: 'corvo.fiscal',
        message: 'crumb-corvo',
        data: { note: CNPJ },
      });

      const result = await p.issue({
        ...credentials(environment),
        invoiceId: 'inv',
        tenantId: '11111111-1111-4111-8111-111111111111',
        number: 1,
      });
      await flushed();

      expect(result).toMatchObject({
        success: false,
        errorCode: 'FISCAL_REJECTED',
        errorMessage: SEFIN_MESSAGE,
        refusal: { httpStatus: 403 },
      });
      expect(diagnostics()).toEqual([
        {
          event: 'sefin_access_denied',
          status: 403,
          host,
          sefinEnvironment,
          responseBody: expect.stringContaining('IIS fake denial'),
          truncated: false,
        },
      ]);
      const logged = String(diagnostics()[0].responseBody);
      expect(logged).toContain('11.***.***/0001-81');
      if (kind === 'json')
        expect(() => {
          JSON.parse(logged);
        }).not.toThrow();
      expect(events).toHaveLength(1);
      expect(events[0].level).toBe('warning');
      expect(events[0].contexts?.corvo_access_denied).toEqual(diagnostics()[0]);
      expect(events[0].breadcrumbs ?? []).toEqual([]);
      expect(dump(events)).not.toContain('crumb-');
      expect(dump(events)).not.toContain('Acesso proibido');
      expectClean();
    },
  );

  it('survives sanitizeSentryEvent and drops everything else', () => {
    const event = sanitizeSentryEvent({
      type: undefined,
      extra: { other: 'extra-secret' },
      breadcrumbs: [{ category: 'http', message: 'crumb-secret' }],
      contexts: {
        other: { value: 'context-secret' },
        corvo_access_denied: {
          event: 'sefin_access_denied',
          status: 403,
          host: 'sefin.nfse.gov.br',
          sefinEnvironment: 'production',
          responseBody: `body ${CNPJ} token=fake-token-value`,
          truncated: false,
          injected: 'injected-secret',
        },
      },
    });
    const out = dump(event);
    expect(out).toContain('sefin.nfse.gov.br');
    expect(out).toContain('11.***.***/0001-81');
    for (const leak of [
      'extra-secret',
      'crumb-secret',
      'context-secret',
      'injected-secret',
      CNPJ,
      'fake-token-value',
    ])
      expect(out).not.toContain(leak);
  });

  it('drops a diagnostic context with an unknown host or event', () => {
    for (const bad of [
      { host: 'evil.example.invalid' },
      { event: 'something_else' },
      { status: 500 },
    ]) {
      const event = sanitizeSentryEvent({
        contexts: {
          corvo_access_denied: {
            event: 'sefin_access_denied',
            status: 403,
            host: 'sefin.nfse.gov.br',
            sefinEnvironment: 'production',
            responseBody: '',
            truncated: false,
            ...bad,
          },
        },
      } as unknown as Parameters<typeof sanitizeSentryEvent>[0]);
      expect(event.contexts).toEqual({});
    }
  });

  it('honours the homologation-only switch for a live invoice', async () => {
    const p = provider({ NFSE_SEFIN_ENVIRONMENT: 'restricted' });
    jest
      .spyOn(NfseClient.prototype, 'fetchByChave')
      .mockRejectedValue(new ForbiddenError(''));
    await expect(
      p.queryByAccessKey('k', 'live', credentials('live')),
    ).rejects.toThrow(SEFIN_MESSAGE);
    expect(diagnostics()[0]).toMatchObject({
      host: 'sefin.producaorestrita.nfse.gov.br',
      sefinEnvironment: 'restricted',
      responseBody: '',
    });
  });

  it('rethrows the same instance with only the message changed (query)', async () => {
    const error = new ForbiddenError(dirty);
    const headers = error.headers;
    jest.spyOn(NfseClient.prototype, 'fetchByChave').mockRejectedValue(error);
    await expect(
      provider().queryByAccessKey('k', 'test', credentials('test')),
    ).rejects.toBe(error);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.message).toBe(SEFIN_MESSAGE);
    expect(error.status).toBe(403);
    expect(error.body).toBe(dirty);
    expect(error.headers).toBe(headers);
    expect(error.stack ?? '').not.toContain('Acesso proibido');
    expect(diagnostics()).toHaveLength(1);
    expectClean();
  });

  it('covers queryByDps, cancel (thrown and returned) and the portal feed', async () => {
    const dps = new ForbiddenError(dirty);
    jest.spyOn(NfseClient.prototype, 'fetchDpsStatus').mockRejectedValue(dps);
    await expect(
      provider().queryByDps('DPS1', credentials('test')),
    ).rejects.toBe(dps);
    expect(diagnostics()).toHaveLength(1);

    const thrown = new ForbiddenError(dirty);
    jest.spyOn(NfseClient.prototype, 'cancelar').mockRejectedValue(thrown);
    const p = provider();
    withStore(p, []);
    await expect(
      p.cancel({
        ...credentials('live'),
        invoiceId: 'i',
        tenantId: '11111111-1111-4111-8111-111111111111',
        accessKey: 'k',
        eventAuthor: { cnpj: CNPJ },
        reason: 'other',
        description: 'fake',
      } as unknown as ICancelPayload),
    ).rejects.toBe(thrown);
    expect(thrown.message).toBe(SEFIN_MESSAGE);
    expect(diagnostics()).toHaveLength(2);
    expect(diagnostics()[1]).toMatchObject({ host: 'sefin.nfse.gov.br' });

    const returned = new ForbiddenError(dirty);
    jest
      .spyOn(NfseClient.prototype, 'replayPendingEvents')
      .mockResolvedValue([
        { status: 'failed_permanent', error: returned },
      ] as never);
    const p2 = provider();
    withStore(p2, [{ kind: 'cancelamento_simples', id: 'c' }]);
    const result = await p2.cancel({
      ...credentials('test'),
      invoiceId: 'i',
      tenantId: '11111111-1111-4111-8111-111111111111',
      accessKey: 'k',
      eventAuthor: { cnpj: CNPJ },
      reason: 'other',
      description: 'fake',
    } as unknown as ICancelPayload);
    expect(result).toMatchObject({
      status: 'rejected',
      errorMessage: SEFIN_MESSAGE,
    });
    expect(diagnostics()).toHaveLength(3);
    await flushed();
    expectClean();
  });

  it('labels an ADN 403 with the ADN host, not as Sefin', async () => {
    const error = new ForbiddenError(dirty);
    jest.spyOn(NfseClient.prototype, 'fetchByNsu').mockRejectedValue(error);
    await expect(
      provider().fetchPortalDocuments(credentials('live'), 'live', 0),
    ).rejects.toBe(error);
    expect(error.message).toContain('ADN');
    expect(error.message).not.toContain('Sefin');
    expect(diagnostics()).toEqual([
      expect.objectContaining({
        event: 'adn_access_denied',
        host: 'adn.nfse.gov.br',
        sefinEnvironment: 'production',
      }),
    ]);
    await flushed();
    expect(events[0].contexts?.corvo_access_denied).toMatchObject({
      host: 'adn.nfse.gov.br',
    });
    expectClean();
  });

  it('records one 403 once even when it crosses several layers', async () => {
    const limiter = {
      acquire: jest.fn().mockResolvedValue(undefined),
      noteError: jest.fn().mockResolvedValue(undefined),
    };
    const p = provider({}, limiter);
    const store = withStore(p, [
      { kind: 'emission', id: 'e', idDps: 'x', attempts: 0 },
    ]);
    const error = new ForbiddenError(dirty);
    jest.spyOn(NfseClient.prototype, 'fetchDpsStatus').mockRejectedValue(error);
    await expect(
      p.issue({
        ...credentials('test'),
        invoiceId: 'inv',
        tenantId: '11111111-1111-4111-8111-111111111111',
        number: 1,
      }),
    ).rejects.toBe(error);
    // The same error seen again by another layer is not recorded twice.
    await (
      p as unknown as {
        noteReplayError(
          environment: string,
          result: { status: string; error: unknown },
        ): Promise<void>;
      }
    ).noteReplayError('test', { status: 'failed_permanent', error });
    expect(store.save).not.toHaveBeenCalled();
    expect(diagnostics()).toHaveLength(1);
    expect(limiter.noteError).toHaveBeenCalledWith('sefin:restricted', error);
    await flushed();
    expect(events).toHaveLength(1);
  });

  it('leaves other statuses and their messages alone', async () => {
    const error = new HttpStatusError(400, dirty);
    jest.spyOn(NfseClient.prototype, 'fetchByChave').mockRejectedValue(error);
    const before = error.message;
    await expect(
      provider().queryByAccessKey('k', 'live', credentials('live')),
    ).rejects.toBe(error);
    expect(error.message).toBe(before);
    expect(diagnostics()).toHaveLength(0);
    await flushed();
    expect(events).toHaveLength(0);
  });

  it('does not change the outcome when the logger or Sentry fail', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {
      throw new Error('logger down');
    });
    jest
      .spyOn(Sentry.getClient()!.getTransport()!, 'send')
      .mockImplementation(() => {
        throw new Error('sentry down');
      });
    const error = new ForbiddenError(dirty);
    jest.spyOn(NfseClient.prototype, 'fetchByChave').mockRejectedValue(error);
    await expect(
      provider().queryByAccessKey('k', 'test', credentials('test')),
    ).rejects.toBe(error);
    expect(error.message).toBe(SEFIN_MESSAGE);
  });
});
