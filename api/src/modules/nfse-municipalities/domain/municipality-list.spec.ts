import { referenceList } from '../application/nfse-municipalities.service';
import {
  buildMunicipalityRows,
  toMunicipalityList,
  type MunicipalityRow,
} from './municipality-list';

const reference = referenceList();

/** The panel answers that would reproduce `rows`. */
const panelOf = (rows: readonly MunicipalityRow[]) =>
  rows.map(([, name, uf, status]) => [
    uf,
    name.toUpperCase(),
    status > 0 ? 'Sim' : 'Não',
    status === 2 ? 'Sim' : 'Não',
    'Ativo operacional',
  ]);

const changeFirst = (count: number) => {
  const panel = panelOf(reference.rows);
  for (let i = 0; i < count; i += 1) {
    const was = reference.rows[i][3];
    panel[i][2] = 'Sim';
    panel[i][3] = was === 2 ? 'Não' : 'Sim';
  }
  return panel;
};

describe('buildMunicipalityRows', () => {
  it('rebuilds the known list, keeping names, codes and start dates', () => {
    const rows = buildMunicipalityRows(panelOf(reference.rows), reference.rows);
    expect(rows).toEqual(reference.rows);
    expect(toMunicipalityList(rows, '2026-12-31').counts).toEqual(
      reference.counts,
    );
  });

  it('gives the three statuses', () => {
    const panel = panelOf(reference.rows);
    panel[0].splice(2, 2, 'Não', 'Sim');
    panel[1].splice(2, 2, 'Sim', 'Não');
    panel[2].splice(2, 2, 'Sim', 'Sim');
    const rows = buildMunicipalityRows(panel, reference.rows);
    const status = (i: number) =>
      rows.find((row) => row[0] === reference.rows[i][0])![3];
    expect([status(0), status(1), status(2)]).toEqual([0, 1, 2]);
  });

  it('matches a municipality the Receita calls by another name', () => {
    const panel = panelOf(reference.rows);
    const i = reference.rows.findIndex((row) => row[0] === 2104552);
    panel[i][1] = 'GOVERNADOR EDISON LOBÃO';
    const rows = buildMunicipalityRows(panel, reference.rows);
    expect(rows.find((row) => row[0] === 2104552)![1]).toBe(
      'Ribeirãozinho do Maranhão',
    );
  });

  it('keeps the date of the last good list', () => {
    const previous = reference.rows.map((row) => [...row] as MunicipalityRow);
    previous[0][4] = '2020-01-02';
    const rows = buildMunicipalityRows(
      panelOf(reference.rows),
      reference.rows,
      previous,
    );
    expect(rows.find((row) => row[0] === previous[0][0])![4]).toBe(
      '2020-01-02',
    );
  });

  const limit = Math.floor(reference.rows.length * 0.1);

  it('accepts a change in up to 10% of the municipalities', () => {
    expect(() =>
      buildMunicipalityRows(changeFirst(limit), reference.rows),
    ).not.toThrow();
  });

  it.each<[string, () => unknown[][], RegExp]>([
    [
      'a change above 10%',
      () => changeFirst(limit + 1),
      /changed status, more than 10%/,
    ],
    ['a missing row', () => panelOf(reference.rows).slice(1), /rows/],
    [
      'an extra row',
      () => [...panelOf(reference.rows), panelOf(reference.rows)[0]],
      /rows/,
    ],
    [
      'the same municipality twice',
      () => {
        const panel = panelOf(reference.rows);
        panel[1] = panel[0];
        return panel;
      },
      /appears twice/,
    ],
    [
      'an unknown municipality',
      () => {
        const panel = panelOf(reference.rows);
        panel[0][1] = 'CIDADE QUE NAO EXISTE';
        return panel;
      },
      /No known municipality/,
    ],
    [
      'an unexpected answer',
      () => {
        const panel = panelOf(reference.rows);
        panel[0][3] = 'Talvez';
        return panel;
      },
      /AderenteEmissorNacional/,
    ],
    [
      'a row without a name',
      () => {
        const panel: unknown[][] = panelOf(reference.rows);
        panel[0][1] = null;
        return panel;
      },
      /no state or name/,
    ],
  ])('refuses %s', (_, panel, message) => {
    expect(() => buildMunicipalityRows(panel(), reference.rows)).toThrow(
      message,
    );
  });

  it('refuses a known list without the 27 states', () => {
    const known = reference.rows.filter((row) => row[2] !== 'AC');
    expect(() => buildMunicipalityRows(panelOf(known), known)).toThrow(
      /27 states/,
    );
  });
});
