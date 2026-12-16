import { INfeMarketplaceRepository } from '../domain/nfe-marketplace';
import type {
  NewNfeMarketplace,
  NfeMarketplace,
} from '../domain/nfe-marketplace';
import {
  MAX_MARKETPLACES_PER_COMPANY,
  NfeMarketplacesService,
} from './nfe-marketplaces.service';

class MemoryRepository extends INfeMarketplaceRepository {
  rows: NfeMarketplace[] = [];
  list() {
    return Promise.resolve([...this.rows]);
  }
  save(companyId: string, _tenantId: string, input: NewNfeMarketplace) {
    const found = this.rows.find((r) => r.cnpj === input.cnpj);
    const row = {
      id: found?.id ?? `m${this.rows.length + 1}`,
      companyId,
      createdAt: new Date(),
      ...input,
    };
    this.rows = [...this.rows.filter((r) => r.cnpj !== input.cnpj), row];
    return Promise.resolve(row);
  }
  delete(id: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => r.id !== id);
    return Promise.resolve(this.rows.length < before);
  }
}

describe('NfeMarketplacesService', () => {
  const setup = () => {
    const repo = new MemoryRepository();
    return { repo, service: new NfeMarketplacesService(repo) };
  };

  it('saves the CNPJ without punctuation and trims name and store id', async () => {
    const { service } = setup();
    const saved = await service.save('c1', 't1', {
      name: ' TikTok Shop ',
      cnpj: '11.222.333/0001-81',
      storeId: ' minha-loja ',
    });
    expect(saved).toMatchObject({
      name: 'TikTok Shop',
      cnpj: '11222333000181',
      storeId: 'minha-loja',
    });
  });

  it('updates the marketplace with the same CNPJ instead of repeating it', async () => {
    const { service, repo } = setup();
    await service.save('c1', 't1', {
      name: 'TikTok',
      cnpj: '11222333000181',
      storeId: 'a1',
    });
    await service.save('c1', 't1', {
      name: 'TikTok Shop',
      cnpj: '11.222.333/0001-81',
      storeId: 'a2',
    });
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({ name: 'TikTok Shop', storeId: 'a2' });
  });

  it('refuses an invalid CNPJ', async () => {
    const { service } = setup();
    await expect(
      service.save('c1', 't1', {
        name: 'X',
        cnpj: '11.222.333/0001-82',
        storeId: 'ab',
      }),
    ).rejects.toMatchObject({ response: { code: 'MARKETPLACE_CNPJ_INVALID' } });
  });

  it('keeps up to 30 marketplaces per company, but the same CNPJ still updates', async () => {
    const { service, repo } = setup();
    repo.rows = Array.from(
      { length: MAX_MARKETPLACES_PER_COMPANY },
      (_, i) => ({
        id: `m${i}`,
        companyId: 'c1',
        name: `Loja ${i}`,
        cnpj: i === 0 ? '11222333000181' : String(i).padStart(14, '0'),
        storeId: 'ab',
        createdAt: new Date(),
      }),
    );
    await expect(
      service.save('c1', 't1', {
        name: 'X',
        cnpj: '27125453000109',
        storeId: 'ab',
      }),
    ).rejects.toMatchObject({ response: { code: 'MARKETPLACES_LIMIT' } });
    await expect(
      service.save('c1', 't1', {
        name: 'Y',
        cnpj: repo.rows[0].cnpj,
        storeId: 'cd',
      }),
    ).resolves.toMatchObject({ name: 'Y', storeId: 'cd' });
  });

  it('says when the marketplace to remove does not exist', async () => {
    const { service } = setup();
    await expect(service.delete('nope', 'c1', 't1')).rejects.toMatchObject({
      response: { code: 'MARKETPLACE_NOT_FOUND' },
    });
  });

  it('saves the alphanumeric CNPJ in upper case', async () => {
    const { service } = setup();
    const saved = await service.save('c1', 't1', {
      name: 'Loja',
      cnpj: '12.abc.345/01de-35',
      storeId: 'loja-1',
    });
    expect(saved.cnpj).toBe('12ABC34501DE35');
  });
});
