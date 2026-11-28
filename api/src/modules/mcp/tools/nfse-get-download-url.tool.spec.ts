import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import {
  NFSE_GET_DOWNLOAD_URL_TOOL,
  createNfseGetDownloadUrlHandler,
} from './nfse-get-download-url.tool';

const INVOICE_ID = '11111111-1111-4111-8111-111111111111';
const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as AuthContext;

describe('nfse_get_download_url tool', () => {
  it('returns the temporary signed URL generated for the caller tenant', async () => {
    const getDownloadUrl = jest.fn().mockResolvedValue({
      url: 'https://storage.example.test/signed-url',
      expiresAt: new Date('2026-10-22T13:00:00.000Z'),
      fileName: 'nfse-3.pdf',
      mimeType: 'application/pdf',
    });
    const findByAccessKeyAndTenantId = jest.fn().mockResolvedValue({
      id: 'invoice-1',
      accessKey: 'access-key',
    });
    const handler = createNfseGetDownloadUrlHandler(
      { getDownloadUrl } as never,
      { findByAccessKeyAndTenantId, findByIdAndTenantId: jest.fn() },
    );

    await expect(
      handler({ access_key: 'access-key', format: 'pdf' }, ctx),
    ).resolves.toEqual({
      invoice_id: 'invoice-1',
      access_key: 'access-key',
      format: 'pdf',
      download_url: 'https://storage.example.test/signed-url',
      expires_at: '2026-10-22T13:00:00.000Z',
      file_name: 'nfse-3.pdf',
      mime_type: 'application/pdf',
    });
    expect(getDownloadUrl).toHaveBeenCalledWith(
      'invoice-1',
      'tenant-1',
      'pdf',
      'test',
    );
  });

  it('rejects unsupported document formats before querying the invoice', async () => {
    const findByAccessKeyAndTenantId = jest.fn();
    const handler = createNfseGetDownloadUrlHandler(
      { getDownloadUrl: jest.fn() } as never,
      { findByAccessKeyAndTenantId, findByIdAndTenantId: jest.fn() },
    );

    await expect(
      handler({ access_key: 'access-key', format: 'html' }, ctx),
    ).rejects.toThrow(/Invalid input: format.*pdf, xml/);
    expect(findByAccessKeyAndTenantId).not.toHaveBeenCalled();
  });

  it('resolves an NFS-e by invoice_id inside the tenant and environment', async () => {
    const getDownloadUrl = jest.fn().mockResolvedValue({
      url: 'https://storage.example.test/signed-url',
      expiresAt: new Date('2026-10-22T13:00:00.000Z'),
      fileName: 'nfse-3.xml',
      mimeType: 'application/xml',
    });
    const findByIdAndTenantId = jest
      .fn()
      .mockResolvedValue({ id: INVOICE_ID, accessKey: 'key-50' });
    const findByAccessKeyAndTenantId = jest.fn();
    const handler = createNfseGetDownloadUrlHandler(
      { getDownloadUrl } as never,
      { findByAccessKeyAndTenantId, findByIdAndTenantId },
    );

    await expect(
      handler({ invoice_id: INVOICE_ID, format: 'xml' }, ctx),
    ).resolves.toMatchObject({
      invoice_id: INVOICE_ID,
      access_key: 'key-50',
      format: 'xml',
    });
    expect(findByIdAndTenantId).toHaveBeenCalledWith(
      INVOICE_ID,
      'tenant-1',
      'test',
    );
    expect(findByAccessKeyAndTenantId).not.toHaveBeenCalled();
    expect(getDownloadUrl).toHaveBeenCalledWith(
      INVOICE_ID,
      'tenant-1',
      'xml',
      'test',
    );
  });

  it('fails clearly for an invoice_id from another workspace and when no id is sent', async () => {
    const handler = createNfseGetDownloadUrlHandler(
      { getDownloadUrl: jest.fn() } as never,
      {
        findByAccessKeyAndTenantId: jest.fn(),
        findByIdAndTenantId: jest.fn().mockResolvedValue(null),
      },
    );
    await expect(
      handler({ invoice_id: INVOICE_ID, format: 'pdf' }, ctx),
    ).rejects.toThrow(/Invoice not found/);
    await expect(handler({ format: 'pdf' }, ctx)).rejects.toThrow(
      'send invoice_id or access_key',
    );
  });

  it('points an NF-e access key to nfse_get', async () => {
    const handler = createNfseGetDownloadUrlHandler(
      { getDownloadUrl: jest.fn() } as never,
      {
        findByAccessKeyAndTenantId: jest.fn(),
        findByIdAndTenantId: jest.fn(),
      },
    );
    await expect(
      handler({ access_key: '3'.repeat(44), format: 'pdf' }, ctx),
    ).rejects.toThrow(/nfse_get with type "nfe" or "nfce"/);
  });

  it('documents a one-hour signed URL for PDF and XML', () => {
    expect(NFSE_GET_DOWNLOAD_URL_TOOL.description).toContain('one hour');
    expect(
      NFSE_GET_DOWNLOAD_URL_TOOL.inputSchema.properties.format.enum,
    ).toEqual(['pdf', 'xml']);
  });
});
