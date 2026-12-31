import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { buildNfceDraft } from '@/modules/nfce/domain/nfce-draft';
import { NfeXmlBuilder } from '../../domain/builder/nfe-xml-builder';
import {
  NFCE_ANONIMA,
  SIMPLES_102,
} from '../../domain/builder/__fixtures__/inputs';
import { buildDraft, type NfeDraft } from '../../domain/nfe-draft';
import type { IIbptTable } from '../../domain/fiscal/ibpt.port';
import { IbptApiClient } from '../../infra/ibpt/ibpt-api.client';
import type { IbptApiRate } from '../../infra/ibpt/ibpt-api.client';
import type { IbptRateCache } from '../../infra/ibpt/ibpt-rate-cache';
import { IbptRatesService } from '../../infra/ibpt/ibpt-rates.service';
import type { IbptTable } from '../../infra/ibpt/ibpt-table';
import { SETTINGS, issuerFixture } from '../../testing/draft-fixture';
import { fixtureIbptTable } from '../../testing/ibpt-fixture';
import { ProductFiscalService } from './product-fiscal.service';

/**
 * Production mode: no local table file, the rates come from the (simulated) IBPT API through the real
 * client, service and fiscal step. Token and CNPJ are made up; nothing here touches the network.
 */
const TOKEN = 'token-ficticio-0000';
const CNPJ = '00000000000191';
const NOW = '2026-11-26T13:00:00Z';

const body = (validTo: string, over: Record<string, unknown> = {}) => ({
  Codigo: '61091000',
  UF: 'SP',
  EX: 0,
  Nacional: 10,
  Estadual: 18,
  Importado: 20,
  Municipal: 0,
  Tipo: '0',
  VigenciaInicio: '01/01/2026',
  VigenciaFim: validTo,
  Chave: 'FICT',
  Versao: 'API.FICT',
  Fonte: 'IBPT',
  ...over,
});
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });

const cachedRate = (validTo: string, version = 'CACHE.FICT'): IbptApiRate => ({
  rates: {
    nationalFederal: '10.00',
    importedFederal: '20.00',
    state: '18.00',
    municipal: '0.00',
  },
  version,
  validFrom: '2026-01-01',
  validTo,
  key: null,
  source: null,
});

function setup(
  opts: { local?: 'none' | 'fixture'; cached?: IbptApiRate } = {},
) {
  const store = new Map<string, IbptApiRate>();
  if (opts.cached) store.set('SP:61091000', opts.cached);
  const cache = {
    get: jest.fn((uf: string, ncm: string) =>
      Promise.resolve(store.get(`${uf}:${ncm}`) ?? null),
    ),
    upsert: jest.fn((uf: string, ncm: string, rate: IbptApiRate) => {
      store.set(`${uf}:${ncm}`, rate);
      return Promise.resolve();
    }),
  };
  const local: IIbptTable =
    opts.local === 'fixture'
      ? fixtureIbptTable()
      : { lookup: () => Promise.resolve({ status: 'unavailable' }) };
  const client = new IbptApiClient({
    get: (key: string) => ({ IBPT_API_TOKEN: TOKEN, IBPT_CNPJ: CNPJ })[key],
  } as unknown as ConfigService);
  const rates = new IbptRatesService(
    local as unknown as IbptTable,
    client,
    cache as unknown as IbptRateCache,
  );
  return { fiscal: new ProductFiscalService(rates), cache };
}

const nfeDraft = (): NfeDraft =>
  buildDraft(SIMPLES_102, issuerFixture(), SETTINGS, 'test');
const nfceDraft = (): NfeDraft =>
  buildNfceDraft(NFCE_ANONIMA, issuerFixture(), SETTINGS, 'test');

const xmlOf = (draft: NfeDraft) => {
  const builder = NfeXmlBuilder.for(draft)
    .withNumber(1, 10)
    .withCnf('12345678')
    .withIssuedAt('2026-11-26T10:00:00-03:00')
    .withVerProc('Corvo 0.0.1');
  return (
    draft.model === 65
      ? builder.withSupplement({
          qrCodeBase: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
          urlChave: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
        })
      : builder
  ).build().xml;
};

describe('vTotTrib with the IBPT API as the only source', () => {
  let fetchMock: jest.SpyInstance;
  let logged: string[];

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date(NOW),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
      ],
    });
    fetchMock = jest.spyOn(global, 'fetch');
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const)
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logged.push(args.map(String).join(' '));
        });
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe.each([
    ['NF-e (55)', nfeDraft, 55],
    ['NFC-e (65)', nfceDraft, 65],
  ])('%s without a local file', (_name, draftOf, model) => {
    it('puts vTotTrib on the item and in ICMSTot when the API answers', async () => {
      fetchMock.mockResolvedValue(json(body('31/12/2999')));
      const { fiscal, cache } = setup();
      const { draft, warnings } = await fiscal.enrich(draftOf(), [{}], {
        pCredSN: '1.25',
      });
      expect(draft.model).toBe(model);
      expect(warnings).toEqual([]);
      const xml = xmlOf(draft);
      expect(xml).toMatch(/<imposto><vTotTrib>\d+\.\d{2}<\/vTotTrib>/);
      expect(xml).toMatch(/<ICMSTot>.*<vTotTrib>\d+\.\d{2}<\/vTotTrib>/s);
      expect(cache.upsert).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['401', () => json({}, 401)],
      ['403', () => json({ Message: 'token' }, 403)],
      [
        'timeout',
        () =>
          Promise.reject(
            Object.assign(new Error('t'), { name: 'TimeoutError' }),
          ),
      ],
      ['incomplete answer', () => json(body('x'))],
    ])(
      'API %s with no stored rate: no vTotTrib (never zero or estimated) and a warning',
      async (_label, answer) => {
        fetchMock.mockImplementation(answer);
        const { draft, warnings } = await setup().fiscal.enrich(
          draftOf(),
          [{}],
          { pCredSN: '1.25' },
        );
        expect(warnings.map((w) => w.code)).toEqual(['IBPT_TABLE_UNAVAILABLE']);
        expect(draft.items[0].calc?.vTotTrib).toBeNull();
        expect(xmlOf(draft)).not.toContain('vTotTrib');
      },
    );

    it('API 404 (unknown NCM): no vTotTrib and IBPT_NCM_NOT_FOUND', async () => {
      fetchMock.mockResolvedValue(json({ Message: 'nope' }, 404));
      const { draft, warnings } = await setup().fiscal.enrich(draftOf(), [{}], {
        pCredSN: '1.25',
      });
      expect(warnings.map((w) => w.code)).toEqual(['IBPT_NCM_NOT_FOUND']);
      expect(xmlOf(draft)).not.toContain('vTotTrib');
    });

    it('a vTotTrib sent by the customer wins, with the API up or down', async () => {
      for (const answer of [
        () => json(body('31/12/2999')),
        () => json({}, 403),
      ]) {
        fetchMock.mockImplementation(answer);
        const { draft } = await setup().fiscal.enrich(
          draftOf(),
          [{ vTotTrib: 1.5 }],
          { pCredSN: '1.25' },
        );
        const xml = xmlOf(draft);
        expect(xml).toContain('<vTotTrib>1.50</vTotTrib>');
        expect(xml.match(/<vTotTrib>1\.50<\/vTotTrib>/g)).toHaveLength(2);
      }
    });
  });

  describe('fallback order: file, cache, API, expired rate', () => {
    const run = (fiscal: ProductFiscalService, now = NOW) =>
      fiscal.run({
        uf: 'SP',
        crt: 1,
        companyPCredSN: null,
        now: new Date(now),
        items: [
          {
            nItem: 1,
            ncm: '61091000',
            origin: 0,
            csosn: '102',
            baseCents: 2000,
            overrides: {},
          },
        ],
      });

    it('a valid local file answers first: no cache read, no API call', async () => {
      const { fiscal, cache } = setup({ local: 'fixture' });
      const out = await run(fiscal);
      expect(out.calc[0].approximateTaxes?.version).toBe('TEST.1');
      expect(cache.get).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a valid cache row answers next, without the API', async () => {
      const { fiscal } = setup({ cached: cachedRate('2999-12-31') });
      const out = await run(fiscal);
      expect(out.calc[0].approximateTaxes?.version).toBe('CACHE.FICT');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('an expired cache row calls the API and replaces the row', async () => {
      fetchMock.mockResolvedValue(json(body('30/06/2999')));
      const { fiscal, cache } = setup({ cached: cachedRate('2026-01-31') });
      const out = await run(fiscal);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(out.calc[0].approximateTaxes?.version).toBe('API.FICT');
      expect(out.warnings).toEqual([]);
      expect(cache.upsert).toHaveBeenCalledTimes(1);
    });

    it('expired cache and API down: the expired rate is used with IBPT_TABLE_EXPIRED', async () => {
      fetchMock.mockResolvedValue(json({}, 403));
      const out = await run(setup({ cached: cachedRate('2026-01-31') }).fiscal);
      expect(out.calc[0].vTotTrib).toBe('5.60');
      expect(out.warnings.map((w) => w.code)).toEqual(['IBPT_TABLE_EXPIRED']);
    });

    it('nothing at all: the note goes out without vTotTrib, with a warning', async () => {
      fetchMock.mockRejectedValue(new Error('offline'));
      const out = await run(setup().fiscal);
      expect(out.calc[0].vTotTrib).toBeNull();
      expect(out.warnings.map((w) => w.code)).toEqual([
        'IBPT_TABLE_UNAVAILABLE',
      ]);
    });

    it('a mixed note: the item the API knows gets vTotTrib, the other is left out, the customer value stays', async () => {
      fetchMock.mockImplementation((url: URL) =>
        Promise.resolve(
          String(url).includes('codigo=61091000')
            ? json(body('31/12/2999'))
            : json({}, 404),
        ),
      );
      const item = (nItem: number, ncm: string, over = {}) => ({
        nItem,
        ncm,
        origin: 0,
        csosn: '102',
        baseCents: 2000,
        overrides: over,
      });
      const out = await setup().fiscal.run({
        uf: 'SP',
        crt: 1,
        companyPCredSN: null,
        now: new Date(NOW),
        items: [
          item(1, '61091000'),
          item(2, '99999999'),
          item(3, '88888888', { vTotTrib: 77 }),
        ],
      });
      expect(out.calc.map((c) => c.vTotTrib)).toEqual(['5.60', null, '0.77']);
      expect(out.warnings.map((w) => [w.code, w.nItem])).toEqual([
        ['IBPT_NCM_NOT_FOUND', 2],
        ['IBPT_NCM_NOT_FOUND', 3],
      ]);
      expect(out.totals?.vTotTrib).toBe(560 + 77);
    });
  });

  describe('New Year in Brasília (the local file is valid until 2026-12-31)', () => {
    const at = (iso: string) => {
      jest.setSystemTime(new Date(iso));
      return new Date(iso);
    };
    const run = (fiscal: ProductFiscalService, now: Date) =>
      fiscal.run({
        uf: 'SP',
        crt: 1,
        companyPCredSN: null,
        now,
        items: [
          {
            nItem: 1,
            ncm: '61091000',
            origin: 0,
            csosn: '102',
            baseCents: 2000,
            overrides: {},
          },
        ],
      });

    it('31/12/2026 23:59 BRT still uses the file: no cache, no API, no warning', async () => {
      const { fiscal, cache } = setup({ local: 'fixture' });
      const out = await run(fiscal, at('2026-12-31T23:59:00-03:00'));
      expect(out.calc[0].approximateTaxes?.version).toBe('TEST.1');
      expect(out.warnings).toEqual([]);
      expect(cache.get).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('01/01/2027 00:00 BRT leaves the file and takes the API rate, with no expiry warning', async () => {
      fetchMock.mockResolvedValue(json(body('30/06/2027')));
      const { fiscal } = setup({ local: 'fixture' });
      const out = await run(fiscal, at('2027-01-01T00:00:00-03:00'));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(out.calc[0].approximateTaxes?.version).toBe('API.FICT');
      expect(out.warnings).toEqual([]);
    });

    it('01/01/2027 00:00 BRT with the API down: the file rate is used with IBPT_TABLE_EXPIRED', async () => {
      fetchMock.mockResolvedValue(json({}, 403));
      const out = await run(
        setup({ local: 'fixture' }).fiscal,
        at('2027-01-01T00:00:00-03:00'),
      );
      expect(out.calc[0].vTotTrib).toBe('5.60');
      expect(out.warnings.map((w) => w.code)).toEqual(['IBPT_TABLE_EXPIRED']);
    });

    it('02:59 UTC of 01/01/2027 is still 31/12 in Brasília (UTC-3): the file is valid', async () => {
      const { fiscal } = setup({ local: 'fixture' });
      const out = await run(fiscal, at('2027-01-01T02:59:00Z'));
      expect(out.warnings).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('never writes the token or the CNPJ in the logs', async () => {
    fetchMock.mockResolvedValue(json({}, 403));
    const { fiscal } = setup();
    await fiscal.enrich(nfeDraft(), [{}], { pCredSN: null });
    await fiscal.enrich(nfceDraft(), [{}], { pCredSN: null });
    expect(logged.length).toBeGreaterThan(0);
    const all = logged.join('\n');
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain(CNPJ);
  });
});
