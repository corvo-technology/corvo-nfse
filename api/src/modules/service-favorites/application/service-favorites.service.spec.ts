import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type {
  IServiceFavoriteRepository,
  ProductStore,
  ServiceFavorite,
} from '../domain/service-favorite';
import {
  MAX_FAVORITES_PER_COMPANY,
  MAX_PRODUCTS_PER_COMPANY,
  ServiceFavoritesService,
} from './service-favorites.service';

const favorite = (n: number): ServiceFavorite => ({
  id: `id-${n}`,
  tenantId: 't',
  companyId: 'c',
  label: `Servico ${n}`,
  description: 'Mensalidade',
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
  createdAt: new Date('2026-01-01T00:00:00Z'),
});

describe('ServiceFavoritesService', () => {
  const input = {
    label: 'Mensalidade',
    description: 'Consultoria mensal',
    serviceCode: '010101',
    amountCents: null,
    municipalityCode: null,
  };

  function build(existing: ServiceFavorite[], removed = true) {
    const byDescription = (description: string) =>
      existing.find(
        (p) => p.description.toLowerCase() === description.toLowerCase(),
      ) ?? null;
    const products = {
      count: jest.fn(() => Promise.resolve(existing.length)),
      findById: jest.fn((id: string) =>
        Promise.resolve(existing.find((p) => p.id === id) ?? null),
      ),
      findByDescription: jest.fn((d: string) =>
        Promise.resolve(byDescription(d)),
      ),
      findByCodes: jest.fn((codes: string[]) =>
        Promise.resolve(
          existing.filter((p) =>
            codes.some((c) => c.toLowerCase() === p.code?.toLowerCase()),
          ),
        ),
      ),
      save: jest.fn().mockResolvedValue(favorite(99)),
      update: jest.fn().mockResolvedValue(favorite(99)),
    } satisfies ProductStore;
    const repo = {
      list: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockResolvedValue(favorite(99)),
      findById: jest.fn((id: string) =>
        Promise.resolve(existing.find((p) => p.id === id) ?? null),
      ),
      updateService: jest.fn().mockResolvedValue(favorite(99)),
      withProductLock: jest.fn(
        (_c: string, _t: string, work: (p: ProductStore) => Promise<unknown>) =>
          work(products),
      ),
      delete: jest.fn().mockResolvedValue(removed),
    } as unknown as jest.Mocked<IServiceFavoriteRepository>;
    return { repo, products, service: new ServiceFavoritesService(repo) };
  }

  it('creates a favorite for the company', async () => {
    const { repo, service } = build([]);
    await expect(service.create('c', 't', input)).resolves.toEqual(
      favorite(99),
    );
    expect(repo.create).toHaveBeenCalledWith('c', 't', input);
  });

  it('refuses more favorites than the limit', async () => {
    const full = Array.from({ length: MAX_FAVORITES_PER_COMPANY }, (_, n) =>
      favorite(n),
    );
    const { repo, service } = build(full);
    await expect(service.create('c', 't', input)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  const productInput = {
    kind: 'product' as const,
    label: 'Camiseta',
    description: 'Camiseta',
    code: '',
    ncm: '61091000',
    unit: 'UN',
    unitPrice: 10,
  };

  it('lists services by default and products on request', async () => {
    const { repo, service } = build([]);
    await service.list('c', 't');
    expect(repo.list).toHaveBeenLastCalledWith('c', 't', 'service', undefined);
    await service.list('c', 't', 'product', 'A1');
    expect(repo.list).toHaveBeenLastCalledWith('c', 't', 'product', 'A1');
  });

  const product = (n: number, code = ''): ServiceFavorite => ({
    ...favorite(n),
    kind: 'product',
    description: `Produto ${n}`,
    code,
  });

  it('counts the limit of each kind apart: 50 services do not block a product', async () => {
    const full = Array.from({ length: MAX_FAVORITES_PER_COMPANY }, (_, n) =>
      favorite(n),
    );
    const { service, products } = build(full);
    products.count.mockResolvedValue(0);
    await expect(service.create('c', 't', productInput)).resolves.toBeDefined();
    await expect(service.create('c', 't', input)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses a new product past 5000 but lets a saved one be updated', async () => {
    expect(MAX_PRODUCTS_PER_COMPANY).toBe(5000);
    const { service, products } = build(
      Array.from({ length: MAX_PRODUCTS_PER_COMPANY }, (_, n) => product(n)),
    );
    await expect(
      service.create('c', 't', { ...productInput, description: 'Novo' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(products.save).not.toHaveBeenCalled();
    await service.create('c', 't', {
      ...productInput,
      description: 'PRODUTO 3',
    });
    expect(products.save).toHaveBeenCalledTimes(1);
  });

  it('refuses the code of another product, not the one the product already has', async () => {
    const { service, products } = build([product(1, 'A'), product(2, 'a')]);
    await expect(
      service.create('c', 't', { ...productInput, code: 'A' }),
    ).rejects.toMatchObject({ response: { code: 'PRODUCT_CODE_TAKEN' } });
    // Repeated in older data: saving one of them again still works.
    await service.create('c', 't', {
      ...productInput,
      description: 'Produto 2',
      code: 'A',
    });
    expect(products.save).toHaveBeenCalledTimes(1);
  });

  it('keeps cfopInterstate when the field is not sent and clears it with null', async () => {
    const { service, products } = build([
      { ...product(1), cfopInterstate: '6102' },
    ]);
    const same = { ...productInput, description: 'Produto 1' };
    await service.create('c', 't', same);
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ cfopInterstate: '6102' }),
    );
    await service.create('c', 't', { ...same, cfopInterstate: null });
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ cfopInterstate: null }),
    );
  });

  it('keeps NCM and price left out of a save by description and clears them with null', async () => {
    const { service, products } = build([
      { ...product(1), ncm: '61091000', unitPrice: 10 },
    ]);
    const same = {
      kind: 'product' as const,
      label: 'Produto 1',
      description: 'Produto 1',
    };
    await service.create('c', 't', same);
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ ncm: '61091000', unitPrice: 10 }),
    );
    await service.create('c', 't', { ...same, ncm: null, unitPrice: null });
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ ncm: null, unitPrice: null }),
    );
    await service.create('c', 't', { ...same, description: 'Novo' });
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ ncm: null, unitPrice: null }),
    );
  });

  const stored = {
    code: 'A1',
    gtin: '7890000000017',
    cest: '2800100',
    cfop: '5405',
    unit: 'CX',
    csosn: '500',
    origin: 0,
  };
  const bySameName = {
    kind: 'product' as const,
    label: 'Produto 1',
    description: 'Produto 1',
  };

  it('keeps every field left out of a save by description and clears the ones sent as null', async () => {
    const { service, products } = build([{ ...product(1), ...stored }]);
    await service.create('c', 't', bySameName);
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining(stored),
    );
    await service.create('c', 't', {
      ...bySameName,
      code: null,
      gtin: null,
      cest: null,
      cfop: null,
      unit: null,
      csosn: null,
      origin: null,
    });
    expect(products.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        code: '',
        gtin: null,
        cest: null,
        cfop: null,
        unit: 'UN',
        csosn: null,
        origin: null,
      }),
    );
  });

  it('gives a new product the defaults for what is left out', async () => {
    const { service, products } = build([]);
    await service.create('c', 't', bySameName);
    expect(products.save).toHaveBeenLastCalledWith({
      ...bySameName,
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

  it('update refuses fields of the other kind and a long product name', async () => {
    const { service, repo, products } = build([product(1), favorite(2)]);
    await expect(
      service.update('id-1', 'c', 't', { serviceCode: '010101' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('id-2', 'c', 't', { ncm: '61091000' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('id-1', 'c', 't', { description: 'x'.repeat(121) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.update('nope', 'c', 't', {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(products.update).not.toHaveBeenCalled();
    expect(repo.updateService).not.toHaveBeenCalled();
  });

  it('update sends only what changed; null code and unit go back to the default', async () => {
    const { service, repo, products } = build([product(1), favorite(2)]);
    await service.update('id-1', 'c', 't', {
      code: null,
      unit: null,
      cest: null,
      gtin: undefined,
    });
    expect(products.update).toHaveBeenCalledWith('id-1', {
      code: '',
      unit: 'UN',
      cest: null,
    });
    await service.update('id-2', 'c', 't', { amountCents: null });
    expect(repo.updateService).toHaveBeenCalledWith('id-2', 'c', 't', {
      amountCents: null,
    });
  });

  it('batch: a repeated or failing row does not stop the others', async () => {
    const { service, products } = build([]);
    products.save
      .mockResolvedValueOnce(favorite(1))
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(favorite(3));
    const row = (description: string, code?: string) => ({
      input: { ...productInput, description, code },
    });
    const result = await service.saveProducts('c', 't', [
      row('A', 'X'),
      row('B', 'x'),
      row('a'),
      row('C'),
      row('D'),
      { errors: [{ field: 'ncm', code: 'ERROR_INVALID', message: 'bad' }] },
    ]);
    expect(result.results.map((r) => r.status)).toEqual([
      'created',
      'error',
      'error',
      'error',
      'created',
      'error',
    ]);
    expect(result.results[1].errors![0]).toMatchObject({ field: 'code' });
    expect(result.results[2].errors![0]).toMatchObject({
      field: 'description',
    });
    expect(result.results[3].errors![0].code).toBe('ERROR_INTERNAL');
    expect(result).toMatchObject({ created: 2, updated: 0, errors: 4 });
  });

  it('answers 404 when the favorite is not found for this tenant', async () => {
    const { service } = build([], false);
    await expect(service.delete('x', 'c', 't')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('deletes within tenant and company', async () => {
    const { repo, service } = build([]);
    await service.delete('x', 'c', 't');
    expect(repo.delete).toHaveBeenCalledWith('x', 'c', 't');
  });
});
