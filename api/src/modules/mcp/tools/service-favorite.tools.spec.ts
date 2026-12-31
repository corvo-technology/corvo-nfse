import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import { ServiceFavoritesService } from '@/modules/service-favorites/application/service-favorites.service';
import {
  createServiceFavoriteCreateBatchHandler,
  createServiceFavoriteCreateHandler,
  createServiceFavoriteUpdateHandler,
  createServiceFavoriteDeleteHandler,
  createServiceFavoriteListHandler,
  SERVICE_FAVORITE_CREATE_TOOL,
} from './service-favorite.tools';

const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;
const companyId = '09947127-2702-4f6d-9da8-cb463608d812';
const favoriteId = '19947127-2702-4f6d-9da8-cb463608d812';
const favorite = {
  id: favoriteId,
  tenantId: 'tenant-1',
  companyId,
  label: 'Mensalidade',
  description: 'Consultoria mensal',
  kind: 'service',
  serviceCode: '010101',
  amountCents: 15000,
  municipalityCode: null,
  code: null,
  gtin: null,
  ncm: null,
  cest: null,
  cfop: null,
  cfopInterstate: null,
  unit: null,
  unitPrice: null,
  csosn: null,
  origin: null,
  createdAt: new Date(),
};

describe('service favorite tools', () => {
  const findById = jest.fn();
  const list = jest.fn();
  const create = jest.fn();
  const del = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    findById.mockResolvedValue({ id: companyId });
    list.mockResolvedValue([favorite]);
    create.mockResolvedValue(favorite);
    del.mockResolvedValue(undefined);
  });

  it('lists the favorites of a company of the caller tenant', async () => {
    const result = await createServiceFavoriteListHandler(
      { list },
      { findById },
    )({ company_id: companyId }, ctx);
    expect(result.favorites[0]).toMatchObject({
      id: favoriteId,
      service_code: '010101',
      amount_cents: 15000,
    });
    expect(findById).toHaveBeenCalledWith(companyId, 'tenant-1', 'test');
    expect(list).toHaveBeenCalledWith(
      companyId,
      'tenant-1',
      'service',
      undefined,
    );
  });

  it('lists the products with kind product', async () => {
    list.mockResolvedValue([
      {
        ...favorite,
        kind: 'product',
        serviceCode: null,
        ncm: '61091000',
        unitPrice: 49.9,
        unit: 'UN',
        code: 'CAM-1',
      },
    ]);
    const result = await createServiceFavoriteListHandler(
      { list },
      { findById },
    )({ company_id: companyId, kind: 'product' }, ctx);
    expect(list).toHaveBeenCalledWith(
      companyId,
      'tenant-1',
      'product',
      undefined,
    );
    expect(result.favorites[0]).toMatchObject({
      kind: 'product',
      ncm: '61091000',
      unit_price: 49.9,
      code: 'CAM-1',
    });
    await expect(
      createServiceFavoriteListHandler({ list }, { findById })(
        { company_id: companyId, kind: 'other' },
        ctx,
      ),
    ).rejects.toThrow(/kind/);
  });

  it('creates a product with defaults and refuses a bad NCM', async () => {
    await createServiceFavoriteCreateHandler({ create }, { findById })(
      {
        company_id: companyId,
        kind: 'product',
        description: ' Camiseta ',
        ncm: '61091000',
        unit_price: 49.9,
      },
      ctx,
    );
    expect(create).toHaveBeenCalledWith(companyId, 'tenant-1', {
      kind: 'product',
      label: 'Camiseta',
      description: 'Camiseta',
      ncm: '61091000',
      unitPrice: 49.9,
    });
    create.mockClear();
    await expect(
      createServiceFavoriteCreateHandler({ create }, { findById })(
        {
          company_id: companyId,
          kind: 'product',
          description: 'x',
          ncm: '123',
          unit_price: 1,
        },
        ctx,
      ),
    ).rejects.toThrow(/ncm/);
    expect(create).not.toHaveBeenCalled();
  });

  it('creates a product with only its name, leaving NCM and price untouched', async () => {
    create.mockClear();
    await createServiceFavoriteCreateHandler({ create }, { findById })(
      { company_id: companyId, kind: 'product', description: 'Camiseta' },
      ctx,
    );
    expect(create).toHaveBeenCalledWith(
      companyId,
      'tenant-1',
      expect.objectContaining({ ncm: undefined, unitPrice: undefined }),
    );
  });

  /** The tool over the real service, with one saved product or none. */
  async function saveProduct(
    saved: object | null,
    args: Record<string, unknown>,
  ) {
    const save = jest.fn().mockResolvedValue(favorite);
    const products = {
      count: jest.fn().mockResolvedValue(saved ? 1 : 0),
      findByDescription: jest.fn().mockResolvedValue(saved),
      findByCodes: jest.fn().mockResolvedValue([]),
      save,
    };
    const service = new ServiceFavoritesService({
      withProductLock: (
        _c: string,
        _t: string,
        work: (store: unknown) => unknown,
      ) => work(products),
    } as never);
    await createServiceFavoriteCreateHandler(service, { findById })(
      {
        company_id: companyId,
        kind: 'product',
        description: 'Camiseta',
        ...args,
      },
      ctx,
    );
    return (save.mock.calls[0] as [unknown])[0];
  }
  const savedValues = {
    code: 'CAM-1',
    gtin: '7891234567895',
    ncm: '61091000',
    cest: '2803800',
    cfop: '5102',
    cfopInterstate: '6102',
    unit: 'CX',
    unitPrice: 49.9,
    csosn: '102',
    origin: 1,
  };
  const savedProduct = {
    ...favorite,
    ...savedValues,
    kind: 'product',
    description: 'Camiseta',
    serviceCode: null,
  };

  it('keeps every saved value of a product when the fields are not sent', async () => {
    await expect(saveProduct(savedProduct, {})).resolves.toMatchObject(
      savedValues,
    );
  });

  it('gives a new product the defaults', async () => {
    await expect(saveProduct(null, {})).resolves.toMatchObject({
      code: '',
      gtin: null,
      ncm: null,
      cest: null,
      cfop: null,
      cfopInterstate: null,
      unit: 'UN',
      unitPrice: null,
      csosn: null,
      origin: null,
    });
  });

  it('clears the saved values sent as null', async () => {
    const nulls = {
      gtin: null,
      ncm: null,
      cest: null,
      cfop: null,
      cfop_interstate: null,
      unit_price: null,
      csosn: null,
      origin: null,
    };
    await expect(saveProduct(savedProduct, nulls)).resolves.toMatchObject({
      code: 'CAM-1',
      gtin: null,
      ncm: null,
      cest: null,
      cfop: null,
      cfopInterstate: null,
      unit: 'CX',
      unitPrice: null,
      csosn: null,
      origin: null,
    });
  });

  it('keeps code and unit on a null the schema does not accept', async () => {
    await expect(
      saveProduct(savedProduct, { code: null, unit: null }),
    ).resolves.toMatchObject({ code: 'CAM-1', unit: 'CX' });
  });

  it('says in the description that a field not sent keeps the saved value', () => {
    expect(SERVICE_FAVORITE_CREATE_TOOL.description).toContain(
      'a field not sent keeps the saved value',
    );
  });

  it('creates a favorite', async () => {
    await createServiceFavoriteCreateHandler({ create }, { findById })(
      {
        company_id: companyId,
        label: ' Mensalidade ',
        description: 'Consultoria mensal',
        service_code: '010101',
        amount_cents: 15000,
      },
      ctx,
    );
    expect(create).toHaveBeenCalledWith(companyId, 'tenant-1', {
      kind: 'service',
      label: 'Mensalidade',
      description: 'Consultoria mensal',
      serviceCode: '010101',
      amountCents: 15000,
      municipalityCode: null,
    });
  });

  it('refuses a bad service code', async () => {
    await expect(
      createServiceFavoriteCreateHandler({ create }, { findById })(
        {
          company_id: companyId,
          label: 'a',
          description: 'b',
          service_code: '12',
        },
        ctx,
      ),
    ).rejects.toThrow(/service_code/);
    expect(create).not.toHaveBeenCalled();
  });

  it('deletes a favorite and propagates not found', async () => {
    const handler = createServiceFavoriteDeleteHandler(
      { delete: del },
      { findById },
    );
    await expect(
      handler({ company_id: companyId, favorite_id: favoriteId }, ctx),
    ).resolves.toEqual({ favorite_id: favoriteId, deleted: true });
    expect(del).toHaveBeenCalledWith(favoriteId, companyId, 'tenant-1');
    del.mockRejectedValue(new Error('Service favorite not found'));
    await expect(
      handler({ company_id: companyId, favorite_id: favoriteId }, ctx),
    ).rejects.toThrow('not found');
  });

  it('edits with the tool names, keeping null and refusing unknown arguments', async () => {
    const update = jest.fn().mockResolvedValue(favorite);
    const handler = createServiceFavoriteUpdateHandler(
      { update },
      { findById },
    );
    await handler(
      {
        company_id: companyId,
        favorite_id: favoriteId,
        unit_price: 10,
        cfop_interstate: null,
      },
      ctx,
    );
    const [id, company, tenant, changes] = update.mock.calls[0] as [
      string,
      string,
      string,
      Record<string, unknown>,
    ];
    expect([id, company, tenant]).toEqual([favoriteId, companyId, 'tenant-1']);
    expect(JSON.parse(JSON.stringify(changes))).toEqual({
      unitPrice: 10,
      cfopInterstate: null,
    });
    await expect(
      handler(
        { company_id: companyId, favorite_id: favoriteId, price: 1 },
        ctx,
      ),
    ).rejects.toThrow(/price/);
    await expect(
      handler(
        {
          company_id: companyId,
          favorite_id: favoriteId,
          cfop_interstate: '5102',
        },
        ctx,
      ),
    ).rejects.toThrow(/cfopInterstate/);
  });

  it('saves a batch and names the failing field as the tool does', async () => {
    const saveProducts = jest.fn((_c: string, _t: string, rows: unknown[]) =>
      Promise.resolve({
        results: rows.map((row, index) => ({
          index,
          status: 'errors' in (row as object) ? 'error' : 'created',
          ...(row as { errors?: [] }),
        })),
        created: 1,
        updated: 0,
        errors: 1,
      }),
    );
    const handler = createServiceFavoriteCreateBatchHandler(
      { saveProducts } as never,
      { findById },
    );
    const result = await handler(
      {
        company_id: companyId,
        items: [
          { description: 'A', ncm: '61091000', unit_price: 1 },
          { description: 'B', unit_price: -1 },
        ],
      },
      ctx,
    );
    expect(result.results[0].status).toBe('created');
    expect(result.results[1].errors).toEqual([
      expect.objectContaining({ field: 'unit_price' }),
    ]);
    await expect(
      handler({ company_id: companyId, items: [] }, ctx),
    ).rejects.toThrow(/items/);
  });

  it('does not touch favorites of a company outside the tenant', async () => {
    findById.mockRejectedValue(new Error('Company not found'));
    await expect(
      createServiceFavoriteListHandler({ list }, { findById })(
        { company_id: companyId },
        ctx,
      ),
    ).rejects.toThrow('Company not found');
    expect(list).not.toHaveBeenCalled();
  });
});
