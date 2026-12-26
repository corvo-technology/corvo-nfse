import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import { createNfeMarketplaceListHandler } from './nfe-marketplace.tools';

const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;
const companyId = '09947127-2702-4f6d-9da8-cb463608d812';
const createdAt = new Date('2026-12-01T10:00:00Z');

describe('nfe_marketplace_list', () => {
  const findById = jest.fn();
  const list = jest.fn();
  beforeEach(() => {
    jest.resetAllMocks();
    findById.mockResolvedValue({ id: companyId });
  });

  it('lists the marketplaces in snake_case', async () => {
    list.mockResolvedValue([
      {
        id: 'm-1',
        companyId,
        name: 'TikTok Shop',
        cnpj: '11222333000181',
        storeId: 'loja-1',
        createdAt,
      },
      {
        id: 'm-2',
        companyId,
        name: 'Outra Plataforma',
        cnpj: '11222333000181',
        storeId: 'loja-2',
        createdAt,
      },
    ]);
    const result = await createNfeMarketplaceListHandler(
      { list },
      { findById },
    )({ company_id: companyId }, ctx);
    expect(result).toEqual([
      {
        id: 'm-1',
        name: 'TikTok Shop',
        cnpj: '11222333000181',
        store_id: 'loja-1',
        created_at: createdAt,
      },
      {
        id: 'm-2',
        name: 'Outra Plataforma',
        cnpj: '11222333000181',
        store_id: 'loja-2',
        created_at: createdAt,
      },
    ]);
    expect(findById).toHaveBeenCalledWith(companyId, 'tenant-1', 'test');
    expect(list).toHaveBeenCalledWith(companyId, 'tenant-1');
  });

  it('returns an empty list when none is saved', async () => {
    list.mockResolvedValue([]);
    const result = await createNfeMarketplaceListHandler(
      { list },
      { findById },
    )({ company_id: companyId }, ctx);
    expect(result).toEqual([]);
  });

  it('refuses a company outside the tenant like the other company tools', async () => {
    findById.mockRejectedValue(new Error('Company not found'));
    await expect(
      createNfeMarketplaceListHandler({ list }, { findById })(
        { company_id: companyId },
        ctx,
      ),
    ).rejects.toThrow('Company not found');
    expect(list).not.toHaveBeenCalled();
  });

  it('refuses a company_id that is not a UUID', async () => {
    await expect(
      createNfeMarketplaceListHandler({ list }, { findById })(
        { company_id: 'x' },
        ctx,
      ),
    ).rejects.toThrow(/company_id/);
  });
});
