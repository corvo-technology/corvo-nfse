import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  createCustomerDeleteHandler,
  createCustomerListHandler,
  createCustomerUpdateHandler,
} from './customer.tools';

const ctx = {
  tenantId: 'tenant-1',
  activeTenantId: 'tenant-1',
  executionEnvironment: 'live',
} as unknown as AuthContext;
const scope = { tenantId: 'tenant-1', environment: 'live' };
const saved = {
  id: '0192aaaa-0000-7000-8000-000000000001',
  taxId: '11222333000181',
  name: 'Acme Ltda',
  foreign: null,
  email: null,
  address: null,
  indIeDest: null,
  stateRegistration: null,
  lastUsedAt: new Date('2026-11-10T12:00:00Z'),
  createdAt: new Date('2026-11-01T12:00:00Z'),
  updatedAt: new Date('2026-11-10T12:00:00Z'),
};

describe('customer tools', () => {
  const directory = {
    find: jest.fn(),
    list: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };
  beforeEach(() => jest.clearAllMocks());

  it('customer_list searches in the connected environment and answers in snake_case', async () => {
    directory.list.mockResolvedValue({ items: [saved], total: 1 });
    await expect(
      createCustomerListHandler(directory)({ search: 'acme' }, ctx),
    ).resolves.toEqual({
      customers: [
        {
          customer_id: '0192aaaa-0000-7000-8000-000000000001',
          tax_id: '11222333000181',
          name: 'Acme Ltda',
          email: null,
          address: null,
          ind_ie_dest: null,
          state_registration: null,
          last_used_at: '2026-11-10T12:00:00.000Z',
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    });
    expect(directory.list).toHaveBeenCalledWith(
      scope,
      { search: 'acme' },
      { limit: 20, offset: 0 },
    );
  });

  it('customer_list works without arguments and refuses a limit above 100', async () => {
    directory.list.mockResolvedValue({ items: [], total: 0 });
    await createCustomerListHandler(directory)(undefined, ctx);
    expect(directory.list).toHaveBeenCalledTimes(1);
    await expect(
      createCustomerListHandler(directory)({ limit: 500 }, ctx),
    ).rejects.toThrow(/Invalid input/);
  });

  it('customer_update sends the NF-e address and state registration', async () => {
    directory.update.mockResolvedValue(saved);
    await createCustomerUpdateHandler(directory)(
      {
        tax_id: '11222333000181',
        address: {
          street: ' Av. Paulista ',
          number: '1000',
          district: 'Bela Vista',
          zip: '01310100',
          city_code: '3550308',
          city: 'São Paulo',
          state: 'SP',
        },
        ind_ie_dest: 1,
        state_registration: ' 111222333444 ',
      },
      ctx,
    );
    expect(directory.update).toHaveBeenCalledWith(
      scope,
      { taxId: '11222333000181' },
      expect.objectContaining({
        address: {
          street: 'Av. Paulista',
          number: '1000',
          complement: null,
          district: 'Bela Vista',
          zip: '01310100',
          cityCode: '3550308',
          city: 'São Paulo',
          state: 'SP',
        },
        indIeDest: 1,
        stateRegistration: '111222333444',
      }),
    );
    await expect(
      createCustomerUpdateHandler(directory)(
        { tax_id: '11222333000181', address: { street: 'x' } },
        ctx,
      ),
    ).rejects.toThrow(/Invalid input/);
  });

  it('customer_update accepts a document with punctuation and changes only what was sent', async () => {
    directory.update.mockResolvedValue({ ...saved, name: 'Acme S.A.' });
    await expect(
      createCustomerUpdateHandler(directory)(
        { tax_id: '11.222.333/0001-81', name: ' Acme S.A. ' },
        ctx,
      ),
    ).resolves.toMatchObject({ tax_id: '11222333000181', name: 'Acme S.A.' });
    expect(directory.update).toHaveBeenCalledWith(
      scope,
      { taxId: '11222333000181' },
      {
        name: 'Acme S.A.',
        email: undefined,
      },
    );
  });

  it('customer_update removes the email with null and needs something to change', async () => {
    directory.update.mockResolvedValue(saved);
    await createCustomerUpdateHandler(directory)(
      { tax_id: '11222333000181', email: null },
      ctx,
    );
    expect(directory.update).toHaveBeenCalledWith(
      scope,
      { taxId: '11222333000181' },
      {
        name: undefined,
        email: null,
      },
    );
    await expect(
      createCustomerUpdateHandler(directory)({ tax_id: '11222333000181' }, ctx),
    ).rejects.toThrow(/send name, email/);
  });

  it('reports an unknown customer and an invalid document', async () => {
    directory.update.mockResolvedValue(null);
    directory.find.mockResolvedValue(null);
    directory.remove.mockResolvedValue(false);
    await expect(
      createCustomerUpdateHandler(directory)(
        { tax_id: '11222333000181', name: 'X' },
        ctx,
      ),
    ).rejects.toThrow('Customer not found');
    await expect(
      createCustomerDeleteHandler(directory)(
        { tax_id: '11222333000181', confirm: true },
        ctx,
      ),
    ).rejects.toThrow('Customer not found');
    await expect(
      createCustomerDeleteHandler(directory)({ tax_id: '123' }, ctx),
    ).rejects.toThrow(/valid CPF or CNPJ/);
    expect(directory.remove).toHaveBeenCalledTimes(1);
    await expect(
      createCustomerDeleteHandler(directory)({ tax_id: '11222333000181' }, ctx),
    ).rejects.toThrow('Customer not found');
  });

  it('customer_delete without confirm only previews and deletes nothing', async () => {
    directory.find.mockResolvedValue(saved);
    const result = await createCustomerDeleteHandler(directory)(
      { tax_id: '11222333000181' },
      ctx,
    );
    expect(directory.remove).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'preview',
      done: false,
      message: expect.stringContaining('Nothing was done'),
      preview: { tax_id: '11222333000181', name: 'Acme Ltda' },
    });
  });

  const abroad = {
    ...saved,
    id: '0192aaaa-0000-7000-8000-000000000002',
    taxId: null,
    name: 'Globex Inc',
    foreign: {
      taxId: '123456789',
      country: 'US',
      postalCode: '10001',
      city: 'New York',
      region: 'NY',
      street: 'Main St',
      number: '1',
      district: 'Midtown',
    },
  };

  it('customer_list answers a customer abroad with its id and foreign data', async () => {
    directory.list.mockResolvedValue({ items: [abroad], total: 1 });
    const result = await createCustomerListHandler(directory)({}, ctx);
    expect(result.customers[0]).toMatchObject({
      customer_id: abroad.id,
      tax_id: null,
      foreign: abroad.foreign,
    });
  });

  it('customer_update and customer_delete find a customer abroad by customer_id', async () => {
    directory.update.mockResolvedValue({ ...abroad, name: 'Globex LLC' });
    await createCustomerUpdateHandler(directory)(
      { customer_id: abroad.id, name: 'Globex LLC' },
      ctx,
    );
    expect(directory.update).toHaveBeenCalledWith(
      scope,
      { id: abroad.id },
      { name: 'Globex LLC', email: undefined },
    );
    directory.find.mockResolvedValue(abroad);
    await expect(
      createCustomerDeleteHandler(directory)({ customer_id: abroad.id }, ctx),
    ).resolves.toMatchObject({
      status: 'preview',
      preview: { customer_id: abroad.id, tax_id: null, name: 'Globex Inc' },
    });
    directory.remove.mockResolvedValue(true);
    await expect(
      createCustomerDeleteHandler(directory)(
        { customer_id: abroad.id, confirm: true },
        ctx,
      ),
    ).resolves.toEqual({ customer_id: abroad.id, deleted: true });
    expect(directory.remove).toHaveBeenCalledWith(scope, { id: abroad.id });
  });

  it('customer_delete forgets the customer', async () => {
    directory.remove.mockResolvedValue(true);
    await expect(
      createCustomerDeleteHandler(directory)(
        { tax_id: '529.982.247-25', confirm: true },
        ctx,
      ),
    ).resolves.toEqual({ tax_id: '52998224725', deleted: true });
    expect(directory.remove).toHaveBeenCalledWith(scope, {
      taxId: '52998224725',
    });
  });
});
