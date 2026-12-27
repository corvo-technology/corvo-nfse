import {
  NfseClient,
  NotFoundError,
  type PendingEmission,
  type PendingEvent,
  type RetryStore,
} from 'open-nfse';
import { OpenNfseProvider } from './open-nfse.provider';
import type { IIssuePayload } from './nfse-fiscal-provider';

const ID_DPS = 'DPS353470826146948700014000001000000000001767';
const cutover = '2027-01-01T00:00:00-03:00';

const payload = {
  invoiceId: 'inv-1',
  tenantId: '11111111-1111-4111-8111-111111111111',
  number: 1767,
  issuedAt: new Date('2026-12-31T23:59:00-03:00'),
  environment: 'live',
  pfxBuffer: Buffer.from('pfx'),
  p12Password: 'secret',
} as IIssuePayload;

const pendingIn = (versao: string, attempts = 1): PendingEmission =>
  ({
    kind: 'emission',
    id: `emission:${ID_DPS}`,
    idDps: ID_DPS,
    xmlAssinado: `<DPS versao="${versao}"/>`,
    attempts,
  }) as PendingEmission;

describe('OpenNfseProvider.issue: a pending DPS that crosses the 01/01/2027 layout cutover', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function setup() {
    const config = {
      get: (key: string) =>
        ({ 'rtc.dpsLayout': 'auto', 'rtc.nt009CutoverAt': cutover })[key],
    };
    const provider = new OpenNfseProvider({} as never, config as never);
    let stored: PendingEvent | undefined;
    const store: RetryStore = {
      save: jest.fn((entry: PendingEvent) => {
        stored = entry;
        return Promise.resolve();
      }),
      list: jest.fn(() => Promise.resolve(stored ? [stored] : [])),
      delete: jest.fn(),
    };
    jest.spyOn(provider as never, 'store').mockReturnValue(store as never);
    // No note exists at the Sefin for the Id: the lookup before each replay answers 404.
    jest
      .spyOn(NfseClient.prototype, 'fetchDpsStatus')
      .mockRejectedValue(new NotFoundError('nada'));
    const prepare = jest
      .spyOn(provider as never, 'prepareEmission')
      // The rebuilt DPS leaves in the layout of the client that prepared it.
      .mockImplementation(((client: { options: { dpsLayout: string } }) =>
        Promise.resolve(
          pendingIn(client.options.dpsLayout === 'nt009-r1' ? '1.02' : '1.01'),
        )) as never);
    const layouts: string[] = [];
    // What the library does: no POST when the stored version is not the client's layout.
    const replay = jest
      .spyOn(NfseClient.prototype as never, 'replayPendingEvents')
      .mockImplementation(async function (this: {
        options: { dpsLayout: string };
      }) {
        layouts.push(this.options.dpsLayout);
        const [entry] = await store.list();
        const vigente = this.options.dpsLayout === 'nt009-r1' ? '1.02' : '1.01';
        const guardada = /versao="([^"]*)"/.exec(
          (entry as PendingEmission).xmlAssinado,
        )![1];
        if (guardada !== vigente)
          return [
            {
              id: entry.id,
              status: 'layout_mismatch',
              pending: entry,
              versaoGuardada: guardada,
              versaoVigente: vigente,
            },
          ];
        return [
          layouts.length === 1
            ? {
                id: entry.id,
                status: 'still_pending',
                error: new Error('503'),
              }
            : {
                id: entry.id,
                status: 'success_emission',
                emission: {
                  chaveAcesso: 'K'.repeat(50),
                  nfse: { infNFSe: { nNFSe: '7' } },
                  xmlNfse: '<xml/>',
                },
              },
        ];
      } as never);
    return { provider, store, prepare, replay, layouts };
  }

  it('31/12 23:59 -> 01/01 00:05: rebuilds the DPS in the new layout under the same Id and sends it only then', async () => {
    jest.useFakeTimers();
    const { provider, store, prepare, layouts } = setup();

    // Attempt 1 (still the old layout): the DPS is prepared in 1.01 and the Sefin is down.
    jest.setSystemTime(new Date('2026-12-31T23:59:00-03:00'));
    await expect(provider.issue(payload)).resolves.toMatchObject({
      success: false,
      requiresReconciliation: true,
    });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect((await store.list())[0]).toMatchObject({
      xmlAssinado: '<DPS versao="1.01"/>',
    });

    // Attempt 2, after the cutover: the stored 1.01 is never sent; the DPS is rebuilt in 1.02.
    jest.setSystemTime(new Date('2027-01-01T00:05:00-03:00'));
    await expect(provider.issue(payload)).resolves.toMatchObject({
      success: true,
      nfseNumber: 7,
    });
    expect(layouts).toEqual(['v1.01', 'nt009-r1', 'nt009-r1']);
    expect(prepare).toHaveBeenCalledTimes(2);
    const [rebuilt] = await store.list();
    expect(rebuilt).toMatchObject({
      id: `emission:${ID_DPS}`,
      idDps: ID_DPS,
      xmlAssinado: '<DPS versao="1.02"/>',
    });
  });

  it('asks the Sefin for the Id before rebuilding, and an authorized note is returned without any rebuild', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2027-01-01T00:05:00-03:00'));
    const { provider, store, prepare, replay } = setup();
    await store.save(pendingIn('1.01'));
    jest.spyOn(NfseClient.prototype, 'fetchDpsStatus').mockResolvedValue({
      chaveAcesso: 'K'.repeat(50),
    } as never);
    jest.spyOn(NfseClient.prototype, 'fetchByChave').mockResolvedValue({
      chaveAcesso: 'K'.repeat(50),
      nfse: { infNFSe: { nNFSe: '9' } },
      xmlNfse: '<xml/>',
    } as never);

    await expect(provider.issue(payload)).resolves.toMatchObject({
      success: true,
      nfseNumber: 9,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(replay).not.toHaveBeenCalled();
  });

  it('keeps the same layout and sends the stored XML as it is, before the cutover', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-31T23:00:00-03:00'));
    const { provider, store, prepare, layouts } = setup();
    await store.save(pendingIn('1.01'));
    await provider.issue(payload);
    expect(layouts).toEqual(['v1.01']);
    expect(prepare).not.toHaveBeenCalled();
  });
});
