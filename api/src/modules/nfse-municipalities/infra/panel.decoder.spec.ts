import { PanelRejectedError } from '../domain/municipality-list';
import { decodePanelTable } from './panel.decoder';

const COLUMNS = ['UF', 'NomeMunicipio', 'AderenteAmbienteNacional'];

/** A small answer in the compressed format of the panel. */
const answer = (dataSet: Record<string, unknown> = {}) => ({
  results: [
    {
      result: {
        data: {
          descriptor: { Select: COLUMNS.map((Name) => ({ Name })) },
          dsr: {
            DS: [
              {
                IC: true,
                ValueDicts: { D0: ['AC', 'AL'], D1: ['Sim', 'Não'] },
                PH: [
                  {
                    DM0: [
                      {
                        S: [
                          { N: 'G0', DN: 'D0' },
                          { N: 'G1' },
                          { N: 'G2', DN: 'D1' },
                        ],
                        C: [0, 'ACRELANDIA', 0],
                      },
                      // state and answer repeated (bits 0 and 2)
                      { C: ['BUJARI'], R: 5 },
                      { C: [1, 'ANADIA', 1] },
                      // name null (bit 1), state repeated
                      { C: [0], R: 1, Ø: 2 },
                    ],
                  },
                ],
                ...dataSet,
              },
            ],
          },
        },
      },
    },
  ],
});

describe('decodePanelTable', () => {
  it('expands repeated values, nulls and dictionaries', () => {
    expect(decodePanelTable(answer(), COLUMNS)).toEqual([
      ['AC', 'ACRELANDIA', 'Sim'],
      ['AC', 'BUJARI', 'Sim'],
      ['AL', 'ANADIA', 'Não'],
      ['AL', null, 'Sim'],
    ]);
  });

  it('reads a one-row table that names its value', () => {
    const body = answer({
      PH: [{ DM0: [{ S: [{ N: 'G0' }], G0: 1798726114000 }] }],
    });
    body.results[0].result.data.descriptor.Select = [{ Name: 'DataHora' }];
    expect(decodePanelTable(body, ['DataHora'])).toEqual([[1798726114000]]);
  });

  it.each([
    ['is not complete', { IC: false }, /truncated/],
    ['has a restart token', { RT: [['x']] }, /truncated/],
    ['has no rows', { PH: [{ DM0: [] }] }, /without a table/],
    ['points outside a dictionary', { ValueDicts: {} }, /dictionary/],
    [
      'has other columns',
      { PH: [{ DM0: [{ S: [{ N: 'G0' }], C: ['AC'] }] }] },
      /other columns/,
    ],
    [
      'misses a value',
      {
        PH: [
          { DM0: [{ S: [{ N: 'G0' }, { N: 'G1' }, { N: 'G2' }], C: ['AC'] }] },
        ],
      },
      /missing values/,
    ],
  ])('refuses an answer that %s', (_, dataSet, message) => {
    expect(() => decodePanelTable(answer(dataSet), COLUMNS)).toThrow(message);
  });

  it('refuses other column names and an error answer', () => {
    expect(() => decodePanelTable(answer(), ['UF', 'Outra', 'X'])).toThrow(
      PanelRejectedError,
    );
    expect(() => decodePanelTable({ error: 'x' }, COLUMNS)).toThrow(
      PanelRejectedError,
    );
  });
});
