import {
  NfseClient,
  type CancelarParams,
  ReceitaRejectionError,
  ValidationError,
  type PendingEvent,
  type RetryStore,
} from 'open-nfse';
import { OpenNfseProvider } from './open-nfse.provider';
import type { ICancelPayload } from './nfse-fiscal-provider';

const payload: ICancelPayload = {
  invoiceId: 'inv-1',
  tenantId: '11111111-1111-4111-8111-111111111111',
  accessKey: '3'.repeat(50),
  environment: 'live',
  pfxBuffer: Buffer.from('pfx'),
  p12Password: 'secret',
  eventAuthor: { cnpj: '11222333000181' },
  reason: 'service_not_provided',
  description: 'Serviço não foi prestado ao cliente',
};

function providerWith(pending: PendingEvent[] = []) {
  const store: RetryStore = {
    save: jest.fn(),
    list: jest.fn().mockResolvedValue(pending),
    delete: jest.fn(),
  };
  const provider = new OpenNfseProvider(
    {} as never,
    { get: () => undefined } as never,
  );
  jest.spyOn(provider as any, 'store').mockReturnValue(store);
  return { provider, store };
}

afterEach(() => jest.restoreAllMocks());

describe('OpenNfseProvider.cancel', () => {
  it('sends event 101101 with the mapped reason and the retry store', async () => {
    const cancelar = jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockResolvedValue({ status: 'ok', evento: {} });
    const { provider, store } = providerWith();
    await expect(provider.cancel(payload)).resolves.toEqual({
      status: 'cancelled',
    });
    expect(cancelar).toHaveBeenCalledWith({
      chaveAcesso: payload.accessKey,
      autor: { CNPJ: '11222333000181' },
      cMotivo: '2',
      xMotivo: payload.description,
      tpAmb: payload.environment === 'live' ? '1' : '2',
      retryStore: store,
    });
  });

  it('cancels a note whose access key has letters (leiaute 1.02, Produção Restrita 11/12/2026)', async () => {
    const accessKey = '3534708226146948700014000000000071652612000019EOS8';
    const cancelar = jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockResolvedValue({ status: 'ok', evento: {} });
    const { provider } = providerWith();
    await expect(provider.cancel({ ...payload, accessKey })).resolves.toEqual({
      status: 'cancelled',
    });
    expect(cancelar).toHaveBeenCalledWith(
      expect.objectContaining({ chaveAcesso: accessKey }),
    );
  });

  it('sends the event author as CPF when the resolver chose a person', async () => {
    const cancelar = jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockResolvedValue({ status: 'ok', evento: {} });
    const { provider } = providerWith();
    await provider.cancel({
      ...payload,
      eventAuthor: { cpf: '52998224725' },
    });
    expect(cancelar).toHaveBeenCalledWith(
      expect.objectContaining({ autor: { CPF: '52998224725' } }),
    );
  });

  it('reports pending when the Sefin call fails transiently', async () => {
    jest.spyOn(NfseClient.prototype as any, 'cancelar').mockResolvedValue({
      status: 'retry_pending',
      pending: {},
      error: new Error('timeout'),
    });
    const { provider } = providerWith();
    await expect(provider.cancel(payload)).resolves.toEqual({
      status: 'pending',
      errorMessage: 'timeout',
    });
  });

  it('replays the stored signed event instead of signing a new one', async () => {
    const cancelar = jest.spyOn(NfseClient.prototype as any, 'cancelar');
    const replay = jest
      .spyOn(NfseClient.prototype as any, 'replayPendingEvents')
      .mockResolvedValue([{ id: 'p1', status: 'success', evento: {} }]);
    const { provider, store } = providerWith([
      { kind: 'cancelamento_simples' } as PendingEvent,
    ]);
    await expect(provider.cancel(payload)).resolves.toEqual({
      status: 'cancelled',
    });
    expect(replay).toHaveBeenCalledWith(store);
    expect(cancelar).not.toHaveBeenCalled();
  });

  it('maps a permanent Sefin rejection to rejected', async () => {
    jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      // The jest mock of open-nfse takes (message, code); the real class takes options.
      .mockRejectedValue(
        new (
          ReceitaRejectionError as unknown as new (
            message: string,
            code: string,
          ) => Error
        )('Prazo expirado', 'E0840'),
      );
    const { provider } = providerWith();
    await expect(provider.cancel(payload)).resolves.toEqual({
      status: 'rejected',
      errorCode: 'E0840',
      errorMessage: 'Prazo expirado',
      refusal: expect.anything(),
    });
  });

  it('rethrows unexpected errors so the job retries', async () => {
    jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockRejectedValue(new Error('certificate unreadable'));
    const { provider } = providerWith();
    await expect(provider.cancel(payload)).rejects.toThrow(
      'certificate unreadable',
    );
  });

  describe('replay of a stored cancellation event', () => {
    const stored = [{ kind: 'cancelamento_simples' } as PendingEvent];

    it('maps a permanent replay failure to rejected with code and message', async () => {
      jest
        .spyOn(NfseClient.prototype as any, 'replayPendingEvents')
        .mockResolvedValue([
          {
            id: 'p1',
            status: 'failed_permanent',
            error: new (
              ReceitaRejectionError as unknown as new (
                message: string,
                code: string,
              ) => Error
            )('Prazo expirado', 'E0840'),
          },
        ]);
      const { provider } = providerWith(stored);
      await expect(provider.cancel(payload)).resolves.toEqual({
        status: 'rejected',
        errorCode: 'E0840',
        errorMessage: 'Prazo expirado',
        refusal: expect.anything(),
      });
    });

    it('reports pending with the replay error when still pending', async () => {
      jest
        .spyOn(NfseClient.prototype as any, 'replayPendingEvents')
        .mockResolvedValue([
          { id: 'p1', status: 'still_pending', error: new Error('sefin 503') },
        ]);
      const { provider } = providerWith(stored);
      await expect(provider.cancel(payload)).resolves.toEqual({
        status: 'pending',
        errorMessage: 'sefin 503',
      });
    });

    it('reports pending when the retry window has not elapsed (empty replay)', async () => {
      jest
        .spyOn(NfseClient.prototype as any, 'replayPendingEvents')
        .mockResolvedValue([]);
      const { provider } = providerWith(stored);
      await expect(provider.cancel(payload)).resolves.toEqual({
        status: 'pending',
        errorMessage: 'Awaiting fiscal retry window',
      });
    });
  });

  describe('retry across the 01/01/2027 layout cutover', () => {
    const cutover = '2027-01-01T00:00:00-03:00';

    afterEach(() => jest.useRealTimers());

    it('builds the client of each attempt with the layout in force at that moment, so the stored event is re-signed by the library', async () => {
      jest.useFakeTimers();
      const layouts: unknown[] = [];
      const replay = jest
        .spyOn(NfseClient.prototype as any, 'replayPendingEvents')
        .mockImplementation(function (this: {
          options: { dpsLayout: unknown };
        }) {
          layouts.push(this.options.dpsLayout);
          return Promise.resolve(
            layouts.length === 1
              ? [{ id: 'p1', status: 'still_pending', error: new Error('503') }]
              : [{ id: 'p1', status: 'success', evento: {} }],
          );
        });
      const store: RetryStore = {
        save: jest.fn(),
        list: jest
          .fn()
          .mockResolvedValue([
            { kind: 'cancelamento_simples' } as PendingEvent,
          ]),
        delete: jest.fn(),
      };
      const config = {
        get: (key: string) =>
          ({ 'rtc.dpsLayout': 'auto', 'rtc.nt009CutoverAt': cutover })[key],
      };
      const provider = new OpenNfseProvider({} as never, config as never);
      jest.spyOn(provider as any, 'store').mockReturnValue(store);

      jest.setSystemTime(new Date('2026-12-31T23:59:00-03:00'));
      await expect(provider.cancel(payload)).resolves.toEqual({
        status: 'pending',
        errorMessage: '503',
      });
      jest.setSystemTime(new Date('2027-01-01T00:05:00-03:00'));
      await expect(provider.cancel(payload)).resolves.toEqual({
        status: 'cancelled',
      });

      expect(layouts).toEqual(['v1.01', 'nt009-r1']);
      expect(replay).toHaveBeenCalledTimes(2);
      expect(replay).toHaveBeenLastCalledWith(store);
    });
  });

  it('maps a local validation error to INVALID_FISCAL_INPUT', async () => {
    jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockRejectedValue(
        new (ValidationError as unknown as new (message: string) => Error)(
          'xMotivo is required',
        ),
      );
    const { provider } = providerWith();
    await expect(provider.cancel(payload)).resolves.toEqual({
      status: 'rejected',
      errorCode: 'INVALID_FISCAL_INPUT',
      errorMessage: 'xMotivo is required',
      refusal: { sefinResponse: false, errors: [] },
    });
  });

  it('closes the client after a successful cancellation', async () => {
    jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockResolvedValue({ status: 'ok', evento: {} });
    const close = jest.spyOn(NfseClient.prototype, 'close');
    const { provider } = providerWith();
    await provider.cancel(payload);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes the client even when cancelar throws', async () => {
    jest
      .spyOn(NfseClient.prototype as any, 'cancelar')
      .mockRejectedValue(new Error('certificate unreadable'));
    const close = jest.spyOn(NfseClient.prototype, 'close');
    const { provider } = providerWith();
    await expect(provider.cancel(payload)).rejects.toThrow();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('OpenNfseProvider.cancel: tpAmb of the event (E0803)', () => {
  it.each([
    ['live', '1'],
    ['test', '2'],
  ] as const)(
    'the 101101 event of a %s invoice carries <tpAmb>%s</tpAmb>',
    async (environment, tpAmb) => {
      const cancelar = jest
        .spyOn(NfseClient.prototype as any, 'cancelar')
        .mockResolvedValue({ status: 'ok', evento: {} });
      const { provider } = providerWith();
      await provider.cancel({ ...payload, environment });
      const sent = cancelar.mock.calls[0][0] as CancelarParams;
      expect(sent.tpAmb).toBe(tpAmb);
    },
  );
});

describe('OpenNfseProvider.cancel: version of the event follows the layout in force', () => {
  const clientOf = (
    config: Record<string, string>,
    environment: 'live' | 'test',
    at: Date,
  ) => {
    const provider = new OpenNfseProvider(
      {} as never,
      { get: (key: string) => config[key] } as never,
    );
    const internals = provider as unknown as {
      client: (
        payload: ICancelPayload,
        store: undefined,
        at: Date,
      ) => { options: { dpsLayout: string } };
    };
    return internals.client({ ...payload, environment }, undefined, at);
  };
  it('production before the cutover keeps rtc-v1.01 (event 1.01), also for a note of any layout', () => {
    const client = clientOf(
      { 'rtc.dpsLayout': 'auto' },
      'live',
      new Date('2026-12-20T12:00:00Z'),
    );
    expect(client.options.dpsLayout).toBe('v1.01');
  });

  it('production after the cutover and the Produção Restrita use nt009-r1 (event 1.02)', () => {
    const after = clientOf(
      { 'rtc.dpsLayout': 'auto' },
      'live',
      new Date('2027-01-02T12:00:00Z'),
    );
    expect(after.options.dpsLayout).toBe('nt009-r1');
    const restricted = clientOf(
      { 'rtc.dpsLayout': 'auto', NFSE_SEFIN_ENVIRONMENT: 'restricted' },
      'live',
      new Date('2026-12-11T12:00:00Z'),
    );
    expect(restricted.options.dpsLayout).toBe('nt009-r1');
  });
});
