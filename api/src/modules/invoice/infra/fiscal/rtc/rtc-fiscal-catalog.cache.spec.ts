import { RtcFiscalCatalog } from './rtc-fiscal-catalog';
import type { RtcHttpClient } from './rtc-http-client';

const input = {
  nbsCode: '1.0101.10.00',
  cst: null,
  classCode: null,
  operationIndicator: null,
} as never;

function setup() {
  let now = 1_000_000;
  const request = jest.fn((args: { path: string }) => {
    if (args.path.includes('/nbs/lista'))
      return Promise.resolve({
        status: 200,
        text: JSON.stringify([{ codigo: '1.0101.10.00' }]),
      });
    if (args.path.includes('situacoes'))
      return Promise.resolve({
        status: 200,
        text: JSON.stringify([
          {
            codigoSituacaoTributaria: '000',
            codigoClassificacaoTributaria: '000001',
          },
        ]),
      });
    return Promise.resolve({ status: 404, text: '' });
  });
  const catalog = new RtcFiscalCatalog(
    { request } as unknown as RtcHttpClient,
    { now: () => now },
  );
  const size = () =>
    (catalog as unknown as { cache: Map<string, unknown> }).cache.size;
  return {
    catalog,
    request,
    size,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

const dateOf = (i: number) =>
  new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);

describe('RtcFiscalCatalog cache limits', () => {
  it('never holds more than 500 entries, however many competence dates are asked', async () => {
    const { catalog, size } = setup();
    for (let i = 0; i < 400; i++)
      await catalog.validateClassification(input, dateOf(i));
    expect(size()).toBe(500);
  });

  it('drops the least recently used entry first', async () => {
    const { catalog, request } = setup();
    for (let i = 0; i < 250; i++)
      await catalog.validateClassification(input, dateOf(i));
    // Touch the very first date so it is no longer the oldest.
    await catalog.validateClassification(input, dateOf(0));
    for (let i = 250; i < 300; i++)
      await catalog.validateClassification(input, dateOf(i));
    request.mockClear();
    await catalog.validateClassification(input, dateOf(0));
    expect(request).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('/nbs/lista') }),
    );
  });

  it('removes expired entries instead of keeping them forever', async () => {
    const { catalog, size, advance } = setup();
    for (let i = 0; i < 100; i++)
      await catalog.validateClassification(input, dateOf(i));
    expect(size()).toBe(200);
    advance(7 * 60 * 60 * 1_000);
    await catalog.validateClassification(input, dateOf(1000));
    expect(size()).toBe(2);
  });
});
