import type {
  NfseMunicipalityListRepository,
  StoredMunicipalityList,
} from '../infra/nfse-municipality-list.repository';
import { MAX_RESPONSE_BYTES, NfsePanelClient } from '../infra/panel.client';
import { NfseMunicipalitiesRefreshScheduler } from '../jobs/nfse-municipalities-refresh.scheduler';
import {
  NfseMunicipalitiesService,
  referenceList,
} from './nfse-municipalities.service';

const reference = referenceList();
const now = new Date('2027-01-02T05:40:00Z');

/** A recorded-shape answer of the panel with these columns and rows (no compression). */
const answer = (columns: string[], rows: unknown[][]) => ({
  results: [
    {
      result: {
        data: {
          descriptor: { Select: columns.map((Name) => ({ Name })) },
          dsr: {
            DS: [
              {
                IC: true,
                PH: [
                  {
                    DM0: rows.map((row, i) =>
                      i === 0
                        ? { S: columns.map((_, c) => ({ N: `G${c}` })), C: row }
                        : { C: row },
                    ),
                  },
                ],
              },
            ],
          },
        },
      },
    },
  ],
});

const panelRows = () =>
  reference.rows.map(([, name, uf, status]) => [
    uf,
    name,
    status > 0 ? 'Sim' : 'Não',
    status === 2 ? 'Sim' : 'Não',
    'x',
  ]);

function panelAnswers(rows: unknown[][], day = '2027-01-01') {
  return jest
    .spyOn(global, 'fetch')
    .mockResolvedValueOnce(
      Response.json(answer(['DataHora'], [[Date.parse(`${day}T11:00:00Z`)]])),
    )
    .mockResolvedValueOnce(
      Response.json(
        answer(
          [
            'UF',
            'NomeMunicipio',
            'AderenteAmbienteNacional',
            'AderenteEmissorNacional',
            'StatusPersonalizado',
          ],
          rows,
        ),
      ),
    );
}

function setup(stored: StoredMunicipalityList | null = null) {
  const state = { stored };
  const repository = {
    get: jest.fn(() => Promise.resolve(state.stored)),
    save: jest.fn((list: StoredMunicipalityList) => {
      state.stored = list;
      return Promise.resolve();
    }),
  };
  const service = new NfseMunicipalitiesService(
    new NfsePanelClient(),
    repository as unknown as NfseMunicipalityListRepository,
  );
  return { service, repository, state };
}

afterEach(() => jest.restoreAllMocks());

describe('NfseMunicipalitiesService', () => {
  it('has nothing before the first good refresh', async () => {
    await expect(setup().service.current()).resolves.toBeNull();
  });

  it('reads the panel and saves the list with its date', async () => {
    const fetch = panelAnswers(panelRows());
    const { service } = setup();
    await service.refresh(now);
    const list = (await service.current())!;
    expect(list.source.date).toBe('2027-01-01');
    expect(list.counts).toEqual(reference.counts);
    expect(list.rows).toHaveLength(reference.rows.length);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toContain('/public/reports/querydata');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(init!.signal).toBeDefined();
  });

  const last: StoredMunicipalityList = {
    rows: reference.rows,
    panelDate: '2027-01-01',
  };

  it.each<[string, () => unknown]>([
    [
      'the source is down',
      () => jest.spyOn(global, 'fetch').mockRejectedValue(new Error('timeout')),
    ],
    [
      'the source answers an error status',
      () =>
        jest
          .spyOn(global, 'fetch')
          .mockResolvedValue(new Response('', { status: 503 })),
    ],
    [
      'the source answers something else',
      () =>
        jest
          .spyOn(global, 'fetch')
          .mockImplementation(() => Promise.resolve(new Response('<html>'))),
    ],
    [
      'the answer is too large',
      () =>
        jest
          .spyOn(global, 'fetch')
          .mockResolvedValue(
            new Response(new Uint8Array(MAX_RESPONSE_BYTES + 1)),
          ),
    ],
    ['the list fails a rule', () => panelAnswers(panelRows().slice(1))],
    ['the date goes back', () => panelAnswers(panelRows(), '2026-12-30')],
    [
      'the date is in the future',
      () => panelAnswers(panelRows(), '2027-02-01'),
    ],
  ])('keeps the last good list when %s', async (_, arrange) => {
    arrange();
    const { service, repository, state } = setup(last);
    await expect(service.refresh(now)).rejects.toThrow();
    expect(repository.save).not.toHaveBeenCalled();
    expect(state.stored).toBe(last);
  });
});

describe('NfseMunicipalitiesRefreshScheduler', () => {
  it('does not throw when the refresh fails', async () => {
    const refresh = jest.fn(() => Promise.reject(new Error('down')));
    const scheduler = new NfseMunicipalitiesRefreshScheduler({
      refresh,
    } as unknown as NfseMunicipalitiesService);
    await expect(scheduler.handleDaily()).resolves.toBeUndefined();
    expect(refresh).toHaveBeenCalled();
  });
});
