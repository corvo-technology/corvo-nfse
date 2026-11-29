import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import { createNfseQueryHandler } from './nfse-query.tool';

const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;

describe('nfse_query tool', () => {
  it('finds an NFS-e by access key inside the tenant and environment', async () => {
    const findByAccessKeyAndTenantId = jest.fn().mockResolvedValue({
      status: 'authorized',
      nfseNumber: 7,
      toSnapshot: () => ({ authorizedAt: new Date('2026-11-28T10:00:00Z') }),
      toJSON: () => ({ lastErrorMessage: null }),
    });
    const handler = createNfseQueryHandler({ findByAccessKeyAndTenantId });
    const key = '1'.repeat(50);
    await expect(handler({ access_key: key }, ctx)).resolves.toMatchObject({
      access_key: key,
      status: 'authorized',
      nfse_number: '7',
    });
    expect(findByAccessKeyAndTenantId).toHaveBeenCalledWith(
      key,
      'tenant-1',
      'test',
    );
  });

  it('says it is only for NFS-e when given the 44-digit key of an NF-e or NFC-e', async () => {
    const findByAccessKeyAndTenantId = jest.fn();
    const handler = createNfseQueryHandler({ findByAccessKeyAndTenantId });
    await expect(handler({ access_key: '3'.repeat(44) }, ctx)).rejects.toThrow(
      /nfse_get with type "nfe" or "nfce"/,
    );
    expect(findByAccessKeyAndTenantId).not.toHaveBeenCalled();
  });

  it('lists what is wrong when the key is missing', async () => {
    const handler = createNfseQueryHandler({
      findByAccessKeyAndTenantId: jest.fn(),
    });
    await expect(handler({}, ctx)).rejects.toThrow(
      /Invalid input: access_key: .*string/,
    );
  });
});
