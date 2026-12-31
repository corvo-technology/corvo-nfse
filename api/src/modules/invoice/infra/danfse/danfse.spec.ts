import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseNfseXml } from 'open-nfse';
import {
  formatCTribNac,
  formatCep,
  formatDate,
  formatDateTime,
  formatMoney,
  formatPhone,
  formatTaxId,
} from './danfse-format';
import { buildDanfseView } from './danfse-view';
import { generateDanfse } from './danfse';

const xml = readFileSync(
  join(__dirname, '__fixtures__', 'authorized-nfse.xml'),
  'utf8',
);

describe('danfse formatters', () => {
  it('formats tax ids, including alphanumeric CNPJ', () => {
    expect(formatTaxId('61469487000140')).toBe('61.469.487/0001-40');
    expect(formatTaxId('11144477735')).toBe('111.444.777-35');
    expect(formatTaxId('RLJ1XFI8000102')).toBe('RL.J1X.FI8/0001-02');
    expect(formatTaxId(undefined)).toBe('-');
  });

  it('formats phone, CEP, money, dates and codes', () => {
    expect(formatPhone('1433358959')).toBe('(14) 3335-8959');
    expect(formatPhone('14999998888')).toBe('(14) 99999-8888');
    expect(formatCep('19900011')).toBe('19900-011');
    expect(formatMoney(1234.5)).toBe('R$ 1.234,50');
    expect(formatMoney(undefined)).toBe('-');
    expect(formatDate(new Date('2026-10-16T00:00:00Z'))).toBe('16/10/2026');
    expect(formatDateTime(new Date('2026-10-16T23:33:15Z'))).toBe(
      '16/10/2026 20:33:15',
    );
    expect(formatCTribNac('010301')).toBe('01.03.01');
  });
});

describe('buildDanfseView', () => {
  const nfse = parseNfseXml(xml);

  it('marks homologation notes with the invalid-document stamp', () => {
    const view = buildDanfseView(nfse);
    expect(view.header.homologation).toBe(true);
    expect(view.header.environment).toContain('Homologação');
    expect(view.qrUrl).toBe(
      `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${nfse.infNFSe.chaveAcesso}`,
    );
  });

  it('collapses absent recipient and intermediary into one line', () => {
    const view = buildDanfseView(nfse);
    const messages = view.parties.filter((b) => b.kind === 'message');
    expect(messages.map((m) => m.kind === 'message' && m.message)).toEqual([
      'DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e',
      'INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e',
    ]);
  });

  it('prints "-" for empty fields and omits the empty IBS/CBS block', () => {
    const view = buildDanfseView(nfse);
    expect(view.taxation).toHaveLength(2);
    expect(JSON.stringify(view.totals)).toContain('R$ 49,90');
  });

  it('adds the watermark and the extra notes', () => {
    const view = buildDanfseView(nfse, {
      status: 'cancelled',
      notes: ['Nota de teste'],
    });
    expect(view.header.watermark).toBe('CANCELADA');
    expect(view.additionalInfo).toContain('Nota de teste');
  });

  it('marks a substituted note with the SUBSTITUÍDA watermark and none when valid', () => {
    expect(buildDanfseView(nfse, { status: 'replaced' }).header.watermark).toBe(
      'SUBSTITUÍDA',
    );
    expect(buildDanfseView(nfse).header.watermark).toBeUndefined();
  });

  describe('Finalidade (finNFSe)', () => {
    function finalidade(group: unknown): string {
      const infDPS = nfse.infNFSe.DPS.infDPS;
      const withGroup = {
        ...nfse,
        infNFSe: {
          ...nfse.infNFSe,
          DPS: { ...nfse.infNFSe.DPS, infDPS: { ...infDPS, IBSCBS: group } },
        },
      } as unknown as typeof nfse;
      const cell = buildDanfseView(withGroup)
        .identification.flat()
        .find((c) => c.label === 'Finalidade');
      return cell?.value ?? '';
    }
    const trib = { valores: { trib: { gIBSCBS: {} } } };

    it('maps 0, 1 and 2 as the official generator does', () => {
      expect(finalidade({ ...trib, finNFSe: '0' })).toBe('NFS-e regular');
      expect(finalidade({ ...trib, finNFSe: '1' })).toBe(
        'NFS-e de substituição',
      );
      expect(finalidade({ ...trib, finNFSe: 2 })).toBe('NFS-e de ajuste');
    });

    it('prints "-" when finNFSe is missing or unknown, or there is no IBS/CBS group', () => {
      expect(finalidade({ ...trib })).toBe('-');
      expect(finalidade({ ...trib, finNFSe: '7' })).toBe('-');
      expect(finalidade(undefined)).toBe('-');
    });
  });
});

describe('generateDanfse', () => {
  it('produces a one-page A4 PDF', async () => {
    const pdf = await generateDanfse(parseNfseXml(xml));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);
  });

  it('renders every PDF the same with the fonts opened once', async () => {
    const nfse = parseNfseXml(xml);
    const first = await generateDanfse(nfse);
    const second = await generateDanfse(nfse);
    const info = (pdf: Buffer) => {
      const text = pdf.toString('latin1');
      return {
        pages: text.match(/\/Type \/Page\b/g)?.length,
        fonts: text.match(/\/BaseFont \/[A-Z]{6}\+[A-Za-z-]+/g)?.length,
        eof: text.trimEnd().endsWith('%%EOF'),
      };
    };
    expect(info(second)).toEqual(info(first));
    expect(info(first)).toMatchObject({ pages: 1, eof: true });
    expect(info(first).fonts).toBeGreaterThan(0);
    // Only dates, the document id and the order of the two images may change.
    expect(second.length).toBe(first.length);
  }, 30_000);
});

describe('foreign addresses (endExt) and recipient', () => {
  const base = parseNfseXml(xml);
  const abroad = {
    xLgr: 'Main Street',
    nro: '10',
    xBairro: 'Downtown',
    localidade: {
      endExt: {
        cPais: 'US',
        cEndPost: '10001',
        xCidade: 'New York',
        xEstProvReg: 'NY',
      },
    },
  };
  function withParties(parties: Record<string, unknown>) {
    const infDPS = base.infNFSe.DPS.infDPS;
    return {
      ...base,
      infNFSe: {
        ...base.infNFSe,
        DPS: { ...base.infNFSe.DPS, infDPS: { ...infDPS, ...parties } },
      },
    } as unknown as typeof base;
  }
  const rows = (block: unknown): string =>
    JSON.stringify((block as { rows?: unknown }).rows);
  const grid = (view: ReturnType<typeof buildDanfseView>, title: string) =>
    view.parties.find((b) => b.kind === 'grid' && b.title === title);

  it('prints city/state and country/postal code for taker and intermediary', () => {
    const view = buildDanfseView(
      withParties({
        toma: { identificador: { NIF: 'X123' }, xNome: 'Acme', end: abroad },
        interm: {
          identificador: { NIF: 'Y456' },
          xNome: 'Broker',
          end: abroad,
        },
      }),
    );
    for (const title of ['TOMADOR / ADQUIRENTE', 'INTERMEDIÁRIO DA OPERAÇÃO']) {
      const text = rows(grid(view, title));
      expect(text).toContain('New York / NY');
      expect(text).toContain('US / 10001');
      expect(text).toContain('Main Street, 10 - Downtown');
    }
  });

  it.each([
    ['3550308', 'São Paulo / SP'],
    ['4205407', 'Florianópolis / SC'],
    ['3545803', "Santa Bárbara d'Oeste / SP"],
    ['9999999', '-'],
  ])('prints the city of a taker elsewhere in Brazil (%s)', (cMun, city) => {
    const end = {
      localidade: { endNac: { cMun, CEP: '01001000' } },
      xLgr: 'Rua Teste',
      nro: '10',
      xBairro: 'Centro',
    };
    const view = buildDanfseView(
      withParties({
        toma: { identificador: { CPF: '11144477735' }, xNome: 'Acme', end },
      }),
    );
    const cells = (
      grid(view, 'TOMADOR / ADQUIRENTE') as {
        rows: { label: string; value: string }[][];
      }
    ).rows.flat();
    expect(cells.find((c) => c.label === 'Município / Sigla UF')?.value).toBe(
      city,
    );
  });

  it('prints the city of a recipient and an intermediary elsewhere in Brazil', () => {
    const inCity = (cMun: string) => ({
      localidade: { endNac: { cMun, CEP: '01001000' } },
      xLgr: 'Rua Teste',
      nro: '10',
      xBairro: 'Centro',
    });
    const view = buildDanfseView(
      withParties({
        toma: { identificador: { CPF: '11144477735' }, xNome: 'Acme' },
        interm: {
          identificador: { NIF: 'Y456' },
          xNome: 'Broker',
          end: inCity('4205407'),
        },
        IBSCBS: {
          indDest: '1',
          dest: {
            identificador: { NIF: 'X123' },
            xNome: 'Other',
            end: inCity('3550308'),
          },
          valores: { trib: { gIBSCBS: {} } },
        },
      }),
    );
    expect(rows(grid(view, 'INTERMEDIÁRIO DA OPERAÇÃO'))).toContain(
      'Florianópolis / SC',
    );
    expect(rows(grid(view, 'DESTINATÁRIO DA OPERAÇÃO'))).toContain(
      'São Paulo / SP',
    );
  });

  it('prints the foreign recipient, and collapses it when it is the taker', () => {
    const dest = { identificador: { NIF: 'X123' }, xNome: 'Acme', end: abroad };
    const ibscbs = { indDest: '1', dest, valores: { trib: { gIBSCBS: {} } } };
    const different = buildDanfseView(
      withParties({
        toma: { identificador: { NIF: 'Z999' }, xNome: 'Other' },
        IBSCBS: ibscbs,
      }),
    );
    expect(rows(grid(different, 'DESTINATÁRIO DA OPERAÇÃO'))).toContain(
      'New York / NY',
    );

    const same = buildDanfseView(
      withParties({
        toma: { identificador: { NIF: 'X123' }, xNome: 'Acme' },
        IBSCBS: ibscbs,
      }),
    );
    expect(JSON.stringify(same.parties)).toContain(
      'O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO',
    );
  });

  it('survives a note without the issuer address', () => {
    const noAddress = {
      ...base,
      infNFSe: { ...base.infNFSe, emit: undefined },
    } as unknown as typeof base;
    expect(() => buildDanfseView(noAddress)).not.toThrow();
  });
});
