import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { IbptApiClient } from './ibpt-api.client';

const TOKEN = 'tok-secret-0123456789';
const CNPJ = '00000000000191';

const config = (env: Record<string, string | undefined>) =>
  ({ get: (key: string) => env[key] }) as unknown as ConfigService;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const EXAMPLE = {
  Codigo: '22030000',
  UF: 'SP',
  EX: 0,
  Descricao: 'Cervejas de malte',
  Nacional: 14.07,
  Estadual: 22.0,
  Importado: 18.58,
  Municipal: 0.0,
  Tipo: '0',
  VigenciaInicio: '17/11/2026',
  VigenciaFim: '31/12/2026',
  Chave: 'ABFB0F',
  Versao: '26.2.D',
  Fonte: 'IBPT/empresometro.com.br',
};

describe('IbptApiClient', () => {
  let fetchMock: jest.SpyInstance;
  let logged: string[];

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const)
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...args: unknown[]) => {
          logged.push(args.map(String).join(' '));
        });
  });
  afterEach(() => jest.restoreAllMocks());

  const client = () =>
    new IbptApiClient(config({ IBPT_API_TOKEN: TOKEN, IBPT_CNPJ: CNPJ }));

  it('is disabled without the token or the CNPJ and never calls the network', async () => {
    for (const env of [
      {},
      { IBPT_API_TOKEN: TOKEN },
      { IBPT_CNPJ: CNPJ },
      { IBPT_API_TOKEN: TOKEN, IBPT_CNPJ: '123' },
    ]) {
      const c = new IbptApiClient(config(env));
      expect(c.enabled).toBe(false);
      expect(await c.fetch('SP', '22030000')).toEqual({ status: 'error' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('builds the request with every required parameter and maps the answer', async () => {
    fetchMock.mockResolvedValue(json(EXAMPLE));
    const result = await client().fetch('SP', '22030000');
    expect(result).toEqual({
      status: 'found',
      rate: {
        rates: {
          nationalFederal: '14.07',
          importedFederal: '18.58',
          state: '22.00',
          municipal: '0.00',
        },
        version: '26.2.D',
        validFrom: '2026-11-17',
        validTo: '2026-12-31',
        key: 'ABFB0F',
        source: 'IBPT/empresometro.com.br',
      },
    });
    const url = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]));
    expect(url.origin + url.pathname).toBe(
      'https://apidoni.ibpt.org.br/api/v1/produtos',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      token: TOKEN,
      cnpj: CNPJ,
      codigo: '22030000',
      uf: 'SP',
      ex: '0',
      descricao: 'Produto',
      unidadeMedida: 'UN',
      valor: '1',
      gtin: 'SEM GTIN',
    });
  });

  it('logs one clear error on 403 and never the token', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        json({ Message: 'Token inválido ou expirado para este CNPJ.' }, 403),
      ),
    );
    const c = client();
    expect(await c.fetch('SP', '22030000')).toEqual({ status: 'error' });
    expect(await c.fetch('SP', '22030000')).toEqual({ status: 'error' });
    const errors = logged.filter((l) => l.includes('refused the credentials'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('IBPT_API_TOKEN');
    expect(logged.join('\n')).not.toContain(TOKEN);
  });

  it('answers error on timeout without leaking the URL or the token', async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new Error(`timeout fetching https://x?token=${TOKEN}`), {
        name: 'TimeoutError',
      }),
    );
    expect(await client().fetch('SP', '22030000')).toEqual({ status: 'error' });
    expect(logged.join('\n')).toContain('TimeoutError');
    expect(logged.join('\n')).not.toContain(TOKEN);
  });

  it('answers not_found for 404, an empty body or a malformed NCM', async () => {
    fetchMock.mockResolvedValueOnce(json({ Message: 'nope' }, 404));
    expect(await client().fetch('SP', '99999999')).toEqual({
      status: 'not_found',
    });
    fetchMock.mockResolvedValueOnce(json({}));
    expect(await client().fetch('SP', '99999999')).toEqual({
      status: 'not_found',
    });
    expect(await client().fetch('SP', '123')).toEqual({ status: 'not_found' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('answers error for a 500 or an incomplete answer', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 500));
    expect(await client().fetch('SP', '22030000')).toEqual({ status: 'error' });
    fetchMock.mockResolvedValueOnce(json({ ...EXAMPLE, VigenciaFim: 'x' }));
    expect(await client().fetch('SP', '22030000')).toEqual({ status: 'error' });
  });
});
