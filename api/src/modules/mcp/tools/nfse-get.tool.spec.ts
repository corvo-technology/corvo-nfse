import 'reflect-metadata';
import { InvoiceNotFoundError } from '@/modules/invoice/domain/errors';
import { createNfseGetHandler, withExternalId } from './nfse-get.tool';

const ID = '4f6e2b0a-8a52-4d0e-9a3e-1c2b3d4e5f60';
const ctx = { activeTenantId: 'tenant-1', tenantId: 'tenant-1' } as never;

describe('nfse_get tool', () => {
  it('returns the invoice and its events timeline for the tenant', async () => {
    const findById = jest.fn().mockResolvedValue({
      toJSON: () => ({
        id: ID,
        status: 'authorized',
        tenantId: 'tenant-1',
        idempotencyKey: 'k',
        requestHash: 'h',
        documentKeyVersion: 1,
        fiscalSchemaVersion: '1.01',
        lastErrorProvider: 'sefin',
        emailSnapshot: { send: true },
        updatedAt: new Date(),
        secretInternal: 'x',
        accessKey: 'AK',
        nfseNumber: 7,
        dpsSeries: '1',
        dpsNumber: 9,
        customerSnapshot: { name: 'Ana', taxId: '123', email: 'a@x.com' },
      }),
    });
    const getEvents = jest
      .fn()
      .mockResolvedValue([
        { toJSON: () => ({ toStatus: 'queued' }) },
        { toJSON: () => ({ toStatus: 'authorized' }) },
      ]);
    const result = await createNfseGetHandler({ findById, getEvents })(
      { invoice_id: ID },
      ctx,
    );
    expect(findById).toHaveBeenCalledWith(ID, 'tenant-1', expect.anything());
    expect(getEvents).toHaveBeenCalledWith(ID, 'tenant-1', expect.anything());
    expect(result).toEqual({
      invoice: {
        id: ID,
        status: 'authorized',
        accessKey: 'AK',
        nfseNumber: 7,
        dpsSeries: '1',
        dpsNumber: 9,
        customerSnapshot: { name: 'Ana', taxId: '123', email: 'a@x.com' },
      },
      events: [{ toStatus: 'queued' }, { toStatus: 'authorized' }],
    });
    const json = JSON.stringify(result.invoice);
    for (const forbidden of [
      'tenantId',
      'idempotencyKey',
      'requestHash',
      'documentKeyVersion',
      'fiscalSchemaVersion',
      'lastErrorProvider',
      'emailSnapshot',
      'updatedAt',
      'secretInternal',
    ])
      expect(json).not.toContain(forbidden);
  });

  it('fails for an invoice of another tenant (not found)', async () => {
    const findById = jest.fn().mockRejectedValue(new InvoiceNotFoundError(ID));
    const getEvents = jest.fn();
    await expect(
      createNfseGetHandler({ findById, getEvents })({ invoice_id: ID }, ctx),
    ).rejects.toThrow(`Invoice not found: ${ID}`);
    expect(getEvents).not.toHaveBeenCalled();
  });

  it('rejects an id that is not a UUID', async () => {
    await expect(
      createNfseGetHandler({} as never)({ invoice_id: 'abc' }, ctx),
    ).rejects.toThrow(/Invalid input: invoice_id/);
  });
});

describe('nfse_get by external_id', () => {
  const match = (id: string, type = 'nfse') => ({
    id,
    type,
    status: 'authorized',
    createdAt: '2026-11-01T00:00:00.000Z',
  });

  it('passes a call with invoice_id straight on', async () => {
    const inner = jest.fn().mockResolvedValue('ok');
    const find = jest.fn();
    const handler = withExternalId(find, inner);
    await expect(handler({ invoice_id: ID }, ctx)).resolves.toBe('ok');
    expect(find).not.toHaveBeenCalled();
    expect(inner).toHaveBeenCalledWith({ invoice_id: ID }, ctx);
  });

  it('with one match reads that note, with its own type', async () => {
    const inner = jest.fn().mockResolvedValue('note');
    const find = jest.fn().mockResolvedValue([match(ID, 'nfce')]);
    await expect(
      withExternalId(find, inner)({ external_id: 'PED-1' }, ctx),
    ).resolves.toBe('note');
    expect(find).toHaveBeenCalledWith(ctx, 'PED-1');
    expect(inner).toHaveBeenCalledWith({ invoice_id: ID, type: 'nfce' }, ctx);
  });

  it('with no match says the note was not found', async () => {
    const handler = withExternalId(jest.fn().mockResolvedValue([]), jest.fn());
    await expect(handler({ external_id: 'PED-1' }, ctx)).rejects.toThrow(
      /INVOICE_NOT_FOUND.*PED-1/,
    );
  });

  it('with several matches lists them with their ids instead of picking one', async () => {
    const inner = jest.fn();
    const other = '7a6e2b0a-8a52-4d0e-9a3e-1c2b3d4e5f61';
    const handler = withExternalId(
      jest.fn().mockResolvedValue([match(ID), match(other, 'nfe')]),
      inner,
    );
    const result = await handler({ external_id: 'PED-1' }, ctx);
    expect(inner).not.toHaveBeenCalled();
    expect(result).toEqual({
      ambiguous: true,
      message: expect.stringContaining('invoice_id'),
      matches: [
        {
          invoice_id: ID,
          type: 'nfse',
          status: 'authorized',
          created_at: '2026-11-01T00:00:00.000Z',
        },
        {
          invoice_id: other,
          type: 'nfe',
          status: 'authorized',
          created_at: '2026-11-01T00:00:00.000Z',
        },
      ],
    });
  });

  it('refuses both ids at once, and neither', async () => {
    const handler = withExternalId(jest.fn(), jest.fn());
    await expect(
      handler({ external_id: 'PED-1', invoice_id: ID }, ctx),
    ).rejects.toThrow('not both');
    await expect(handler({}, ctx)).rejects.toThrow(
      'invoice_id or external_id is required',
    );
  });
});
