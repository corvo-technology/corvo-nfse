import { Logger } from '@nestjs/common';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BrasilApiCnpjClient } from './brasilapi-cnpj-client';
import { BrasilApiCustomerRegistry } from './brasilapi-customer-registry';
import { BrasilApiSimplesRegistry } from './brasilapi-simples-registry';

const body = {
  opcao_pelo_simples: true,
  opcao_pelo_mei: false,
  codigo_municipio_ibge: 3550308,
};
const response = (status: number, json: unknown) =>
  Promise.resolve({
    ok: status === 200,
    status,
    json: () => Promise.resolve(json),
  });

describe('BrasilApiSimplesRegistry', () => {
  it('maps the public CNPJ answer', async () => {
    const fetchFn = jest.fn().mockReturnValue(response(200, body));
    const registry = new BrasilApiSimplesRegistry({ fetchFn });
    await expect(registry.lookup('11.222.333/0001-81')).resolves.toEqual({
      optanteSimples: true,
      optanteMei: false,
      municipalityCode: '3550308',
      openingDate: null,
    });
    expect((fetchFn.mock.calls as unknown[][])[0]?.[0]).toBe(
      'https://brasilapi.com.br/api/cnpj/v1/11222333000181',
    );
  });

  it('pads short IBGE codes and tolerates missing fields', async () => {
    const fetchFn = jest
      .fn()
      .mockReturnValue(response(200, { codigo_municipio_ibge: 100108 }));
    await expect(
      new BrasilApiSimplesRegistry({ fetchFn }).lookup('11222333000181'),
    ).resolves.toEqual({
      optanteSimples: null,
      optanteMei: null,
      municipalityCode: '0100108',
      openingDate: null,
    });
  });

  it('caches a successful answer for 24 hours', async () => {
    let now = 1_000;
    const fetchFn = jest.fn().mockImplementation(() => response(200, body));
    const registry = new BrasilApiSimplesRegistry({ fetchFn, now: () => now });
    await registry.lookup('11222333000181');
    now += 23 * 3600_000;
    await registry.lookup('11222333000181');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    now += 2 * 3600_000;
    await registry.lookup('11222333000181');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a 500', () => response(500, {})],
    ['a 429', () => response(429, {})],
    ['a network error', () => Promise.reject(new Error('down'))],
    ['an invalid body', () => response(200, 'nope')],
  ])('returns null on %s and does not cache the failure', async (_n, make) => {
    const fetchFn = jest.fn().mockImplementation(make);
    const registry = new BrasilApiSimplesRegistry({ fetchFn });
    await expect(registry.lookup('11222333000181')).resolves.toBeNull();
    await registry.lookup('11222333000181');
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('gives up after the timeout', async () => {
    const fetchFn = jest.fn().mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        }),
    );
    const registry = new BrasilApiSimplesRegistry({ fetchFn, timeoutMs: 20 });
    await expect(registry.lookup('11222333000181')).resolves.toBeNull();
  });

  it('keeps the letters of an alphanumeric CNPJ', async () => {
    const fetchFn = jest.fn().mockReturnValue(response(200, body));
    await new BrasilApiSimplesRegistry({ fetchFn }).lookup(
      '12.ABC.345/01DE-35',
    );
    expect((fetchFn.mock.calls as unknown[][])[0]?.[0]).toBe(
      'https://brasilapi.com.br/api/cnpj/v1/12ABC34501DE35',
    );
  });

  it('keeps a "not found" for 5 minutes only', async () => {
    let now = 0;
    const fetchFn = jest.fn().mockImplementation(() => response(404, {}));
    const registry = new BrasilApiSimplesRegistry({ fetchFn, now: () => now });
    await registry.lookup('11222333000181');
    now += 4 * 60_000;
    await registry.lookupProfile('11222333000181');
    expect(fetchFn).toHaveBeenCalledTimes(2); // both providers, once
    now += 2 * 60_000;
    await registry.lookup('11222333000181');
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });

  it('sends a User-Agent and Accept header', async () => {
    const fetchFn = jest.fn().mockReturnValue(response(200, body));
    await new BrasilApiSimplesRegistry({ fetchFn }).lookup('11222333000181');
    const init = (fetchFn.mock.calls as unknown[][])[0]?.[1] as {
      headers: Record<string, string>;
    };
    expect(init.headers['User-Agent']).toMatch(/^corvo-nfse\//);
    expect(init.headers.Accept).toBe('application/json');
  });

  it('asks minhareceita.org when BrasilAPI answers 403, and does not keep the failure', async () => {
    const real = JSON.parse(
      readFileSync(
        join(__dirname, 'fixtures/minhareceita-27125453000109.json'),
        'utf8',
      ),
    ) as unknown;
    let primaryDown = true;
    const fetchFn = jest
      .fn()
      .mockImplementation((url: string) =>
        url.includes('brasilapi') && primaryDown
          ? response(403, {})
          : response(200, real),
      );
    const registry = new BrasilApiSimplesRegistry({ fetchFn });
    await expect(
      registry.lookupProfile('27125453000109'),
    ).resolves.toMatchObject({
      status: 'found',
      profile: {
        legalName: 'OLD N7 BARBEARIA LTDA',
        simples: true,
        active: true,
      },
    });
    expect((fetchFn.mock.calls as unknown[][])[1]?.[0]).toBe(
      'https://minhareceita.org/27125453000109',
    );
    primaryDown = false;
    await registry.lookup('27125453000109'); // served by the cache
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('answers null and logs a warning when every provider fails', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const fetchFn = jest.fn().mockImplementation(() => response(403, {}));
    await expect(
      new BrasilApiSimplesRegistry({ fetchFn }).lookupProfile('27125453000109'),
    ).resolves.toEqual({ status: 'unavailable' });
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged).toHaveLength(2);
    expect(logged[0]).toContain('HTTP 403');
    expect(logged.join()).not.toContain('27125453000109');
    warn.mockRestore();
  });

  describe('with a real BrasilAPI answer', () => {
    const real = JSON.parse(
      readFileSync(
        join(__dirname, 'fixtures/brasilapi-27125453000109.json'),
        'utf8',
      ),
    ) as unknown;

    it('builds the profile and the Simples info from the same call', async () => {
      const fetchFn = jest.fn().mockImplementation(() => response(200, real));
      const registry = new BrasilApiSimplesRegistry({ fetchFn });
      await expect(registry.lookup('27125453000109')).resolves.toEqual({
        optanteSimples: true,
        optanteMei: false,
        municipalityCode: '3170206',
        openingDate: '2017-02-16',
      });
      await expect(registry.lookupProfile('27125453000109')).resolves.toEqual({
        status: 'found',
        profile: {
          legalName: 'OLD N7 BARBEARIA LTDA',
          tradeName: 'OLD N7 BARBEARIA',
          address: {
            zip: '38415204',
            street: 'RUA ERMELINDA COSTA SAMPAIO',
            number: '88',
            complement: '',
            district: 'TALISMA (LOTEAMENTO)',
            city: 'UBERLANDIA',
            state: 'MG',
          },
          municipalityCode: '3170206',
          openingDate: '2017-02-16',
          simples: true,
          mei: false,
          active: true,
          situation: 'ATIVA',
          cnae: {
            code: '9602501',
            description: 'Cabeleireiros, manicure e pedicure',
          },
          secondaryCnaes: [
            {
              code: '8599604',
              description:
                'Treinamento em desenvolvimento profissional e gerencial',
            },
            {
              code: '9602502',
              description:
                'Atividades de estética e outros serviços de cuidados com a beleza',
            },
          ],
          suggestedServiceCode: {
            code: '060101',
            description:
              'Barbearia, cabeleireiros, manicuros, pedicuros e congêneres',
          },
        },
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('the customer registry and the company profile share one call', async () => {
      const fetchFn = jest.fn().mockImplementation(() => response(200, real));
      const client = new BrasilApiCnpjClient({ fetchFn });
      await expect(
        new BrasilApiCustomerRegistry({ client }).lookup('27125453000109'),
      ).resolves.toEqual({
        name: 'OLD N7 BARBEARIA LTDA',
        city: 'UBERLANDIA',
        state: 'MG',
      });
      await expect(
        new BrasilApiSimplesRegistry({ client }).lookupProfile(
          '27125453000109',
        ),
      ).resolves.toMatchObject({
        status: 'found',
        profile: { legalName: 'OLD N7 BARBEARIA LTDA' },
      });
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('lookupProfile', () => {
    const full = {
      razao_social: 'EMPRESA EXEMPLO LTDA',
      nome_fantasia: 'EXEMPLO',
      descricao_situacao_cadastral: 'ATIVA',
      codigo_situacao_cadastral: 2,
      descricao_tipo_de_logradouro: 'RUA',
      logradouro: 'DAS FLORES',
      numero: '123',
      complemento: 'SALA 4',
      bairro: 'CENTRO',
      municipio: 'SAO PAULO',
      uf: 'sp',
      cep: '01310100',
      codigo_municipio_ibge: 3550308,
      opcao_pelo_simples: true,
      opcao_pelo_mei: false,
    };

    it('maps the registration data of the CNPJ', async () => {
      const fetchFn = jest.fn().mockReturnValue(response(200, full));
      const registry = new BrasilApiSimplesRegistry({ fetchFn });
      const result = await registry.lookupProfile('11222333000181');
      expect(result.status).toBe('found');
      expect(result).toEqual({
        status: 'found',
        profile: {
          legalName: 'EMPRESA EXEMPLO LTDA',
          tradeName: 'EXEMPLO',
          address: {
            zip: '01310100',
            street: 'RUA DAS FLORES',
            number: '123',
            complement: 'SALA 4',
            district: 'CENTRO',
            city: 'SAO PAULO',
            state: 'SP',
          },
          municipalityCode: '3550308',
          openingDate: null,
          simples: true,
          mei: false,
          active: true,
          situation: 'ATIVA',
          cnae: null,
          secondaryCnaes: [],
          suggestedServiceCode: null,
        },
      });
    });

    it('maps the activities and suggests a service code only when the CNAE is a sure match', async () => {
      const withCnae = (code: number, secondary: unknown[] = []) =>
        jest.fn().mockReturnValue(
          response(200, {
            ...full,
            cnae_fiscal: code,
            cnae_fiscal_descricao: 'Atividade',
            cnaes_secundarios: [{ codigo: 0, descricao: '' }, ...secondary],
          }),
        );
      const profileOf = async (fetchFn: jest.Mock) => {
        const result = await new BrasilApiSimplesRegistry({
          fetchFn,
        }).lookupProfile('11222333000181');
        if (result.status !== 'found') throw new Error('not found');
        return result.profile;
      };
      const known = await profileOf(
        withCnae(6204000, [{ codigo: 9602501, descricao: 'Cabeleireiros' }]),
      );
      expect(known.cnae).toEqual({ code: '6204000', description: 'Atividade' });
      expect(known.secondaryCnaes).toEqual([
        { code: '9602501', description: 'Cabeleireiros' },
      ]);
      expect(known.suggestedServiceCode).toEqual({
        code: '010601',
        description: 'Assessoria e consultoria em informática',
      });
      // Ambiguous between LC 116 items 1.01 and 1.04: no suggestion.
      const unsure = await profileOf(withCnae(6201501));
      expect(unsure.cnae?.code).toBe('6201501');
      expect(unsure.suggestedServiceCode).toBeNull();
    });

    it('flags a CNPJ that is not active', async () => {
      const fetchFn = jest.fn().mockReturnValue(
        response(200, {
          ...full,
          codigo_situacao_cadastral: 8,
          descricao_situacao_cadastral: 'BAIXADA',
        }),
      );
      const profile = await new BrasilApiSimplesRegistry({
        fetchFn,
      }).lookupProfile('11222333000181');
      expect(profile.status === 'found' && profile.profile.active).toBe(false);
      expect(profile.status === 'found' && profile.profile.situation).toBe(
        'BAIXADA',
      );
    });

    it('shares the cache with lookup', async () => {
      const fetchFn = jest.fn().mockImplementation(() => response(200, full));
      const registry = new BrasilApiSimplesRegistry({ fetchFn });
      await registry.lookup('11222333000181');
      await registry.lookupProfile('11222333000181');
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it('says not_found when every provider answers 404 and unavailable on failures', async () => {
      const notFound = jest.fn().mockImplementation(() => response(404, {}));
      await expect(
        new BrasilApiSimplesRegistry({ fetchFn: notFound }).lookupProfile(
          '11222333000181',
        ),
      ).resolves.toEqual({ status: 'not_found' });
      const mixed = jest
        .fn()
        .mockImplementationOnce(() => response(404, {}))
        .mockImplementationOnce(() => response(500, {}));
      await expect(
        new BrasilApiSimplesRegistry({ fetchFn: mixed }).lookupProfile(
          '11222333000181',
        ),
      ).resolves.toEqual({ status: 'unavailable' });
    });

    it('keeps the not_found answer in the cache', async () => {
      const fetchFn = jest.fn().mockImplementation(() => response(404, {}));
      const registry = new BrasilApiSimplesRegistry({ fetchFn });
      await registry.lookupProfile('11222333000181');
      await expect(registry.lookupProfile('11222333000181')).resolves.toEqual({
        status: 'not_found',
      });
      expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('answers unavailable on failure and on timeout', async () => {
      const down = jest.fn().mockRejectedValue(new Error('down'));
      await expect(
        new BrasilApiSimplesRegistry({ fetchFn: down }).lookupProfile(
          '11222333000181',
        ),
      ).resolves.toEqual({ status: 'unavailable' });
      const hang = jest.fn().mockImplementation(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(new Error('aborted')),
            );
          }),
      );
      await expect(
        new BrasilApiSimplesRegistry({
          fetchFn: hang,
          timeoutMs: 20,
        }).lookupProfile('11222333000181'),
      ).resolves.toEqual({ status: 'unavailable' });
    });
  });

  it('bounds the cache, dropping the oldest entry', async () => {
    const fetchFn = jest.fn().mockImplementation(() => response(200, body));
    const registry = new BrasilApiSimplesRegistry({ fetchFn });
    for (let i = 0; i < 1001; i++)
      await registry.lookup(String(i).padStart(14, '0'));
    await registry.lookup('00000000000000');
    expect(fetchFn).toHaveBeenCalledTimes(1002);
  });
});
