import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ConnectorAuthError,
  ConnectorDataError,
  ConnectorTransientError,
} from '../../domain/connector';
import { WooviClient } from './woovi.client';

const END_TO_END = 'E00000000202611291200INSTALLMENT01';
const fixture = () =>
  JSON.parse(
    readFileSync(
      join(__dirname, '__fixtures__', 'api-transaction-installment.json'),
      'utf8',
    ),
  ) as { transaction: Record<string, unknown> };
const res = (status: number, body: unknown = {}) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  }) as Response;
const ask = (fetchFn: jest.Mock, environment: 'test' | 'live' = 'test') =>
  new WooviClient(fetchFn).getPayerByEndToEndId(
    'app-id-1',
    environment,
    END_TO_END,
  );

describe('WooviClient.getPayerByEndToEndId', () => {
  it('asks the transaction with the AppID in Authorization, on the sandbox for test and the real host for live', async () => {
    const fetchFn = jest.fn().mockResolvedValue(res(200, fixture()));
    await ask(fetchFn, 'test');
    await ask(fetchFn, 'live');
    const [[testUrl, init], [liveUrl]] = fetchFn.mock.calls as Array<
      [string, { headers: Record<string, string> }]
    >;
    expect(testUrl).toBe(
      `https://api.woovi-sandbox.com/api/v1/transaction/${END_TO_END}`,
    );
    expect(liveUrl).toBe(
      `https://api.woovi.com/api/v1/transaction/${END_TO_END}`,
    );
    expect(init.headers.Authorization).toBe('app-id-1');
  });

  it('returns the transaction customer, before the payer', async () => {
    const fetchFn = jest.fn().mockResolvedValue(res(200, fixture()));
    await expect(ask(fetchFn)).resolves.toEqual({
      name: 'Cliente Exemplo da Assinatura',
      email: 'cliente.exemplo@example.test',
      taxId: '52998224725',
    });
  });

  it('the customer of the charge comes first, and the payer fills in when nobody else has a document', async () => {
    const withCharge = fixture();
    withCharge.transaction.charge = {
      customer: { name: 'Cobrança Exemplo', taxID: '11222333000181' },
    };
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, withCharge))),
    ).resolves.toMatchObject({ taxId: '11222333000181' });

    const onlyPayer = fixture();
    delete onlyPayer.transaction.customer;
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, onlyPayer))),
    ).resolves.toMatchObject({ taxId: '11144477735', name: 'Pagador Exemplo' });
  });

  it('accepts the document as an object and ignores a masked one', async () => {
    const objectTaxId = fixture();
    objectTaxId.transaction.customer = {
      name: 'Cliente Exemplo',
      taxID: { taxID: '529.982.247-25', type: 'BR:CPF' },
    };
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, objectTaxId))),
    ).resolves.toMatchObject({ taxId: '52998224725' });

    const masked = fixture();
    masked.transaction.customer = { name: 'X', taxID: '***.982.247-**' };
    delete masked.transaction.payer;
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, masked))),
    ).resolves.toBeNull();
  });

  it('a payer without a document gives nothing', async () => {
    const noDocument = fixture();
    noDocument.transaction.customer = { name: 'Sem Documento' };
    noDocument.transaction.payer = { name: 'Outro Sem Documento' };
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, noDocument))),
    ).resolves.toBeNull();
  });

  it('never trusts an answer that is not about the Pix that was asked', async () => {
    const other = fixture();
    other.transaction.endToEndId = 'E00000000202611291200OTHERPIX0001';
    delete other.transaction.endToEndID;
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, other))),
    ).resolves.toBeNull();
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, { transaction: {} }))),
    ).resolves.toBeNull();
    await expect(
      ask(jest.fn().mockResolvedValue(res(200, 'not an object'))),
    ).resolves.toBeNull();
  });

  it('404 means Woovi does not know that Pix', async () => {
    await expect(
      ask(jest.fn().mockResolvedValue(res(404))),
    ).resolves.toBeNull();
  });

  it.each([401, 403])('%s means the AppID was refused', async (status) => {
    await expect(ask(jest.fn().mockResolvedValue(res(status)))).rejects.toThrow(
      ConnectorAuthError,
    );
  });
  it.each([429, 500, 503])('%s is transient', async (status) => {
    await expect(ask(jest.fn().mockResolvedValue(res(status)))).rejects.toThrow(
      ConnectorTransientError,
    );
  });
  it('another refusal is a data error', async () => {
    await expect(ask(jest.fn().mockResolvedValue(res(400)))).rejects.toThrow(
      ConnectorDataError,
    );
  });
  it('a network failure or timeout is transient', async () => {
    await expect(
      ask(jest.fn().mockRejectedValue(new Error('timeout'))),
    ).rejects.toThrow(ConnectorTransientError);
  });
});
