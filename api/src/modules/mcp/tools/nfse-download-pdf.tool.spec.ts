import 'reflect-metadata';
import type { AuthContext } from '@/modules/auth/auth-context';
import { createNfseDownloadPdfHandler } from './nfse-download-pdf.tool';

const INVOICE_ID = '11111111-1111-4111-8111-111111111111';
const ctx = {
  activeTenantId: 'tenant-1',
  executionEnvironment: 'test',
} as unknown as AuthContext;

describe('nfse_download_pdf tool', () => {
  const getDownloadUrl = jest.fn();
  const getPdf = jest.fn();
  const findByAccessKeyAndTenantId = jest.fn();
  const findByIdAndTenantId = jest.fn();
  const handler = createNfseDownloadPdfHandler(
    { getDownloadUrl, getPdf } as never,
    { findByAccessKeyAndTenantId, findByIdAndTenantId },
  );
  beforeEach(() => {
    jest.resetAllMocks();
    findByAccessKeyAndTenantId.mockResolvedValue({ id: 'invoice-1' });
    findByIdAndTenantId.mockResolvedValue({
      id: INVOICE_ID,
      accessKey: 'key-50',
    });
    getDownloadUrl.mockResolvedValue({
      url: 'https://storage.example.test/signed',
      expiresAt: new Date('2026-10-22T13:00:00.000Z'),
      fileName: 'nfse-3.pdf',
      mimeType: 'application/pdf',
    });
    getPdf.mockResolvedValue(Buffer.from('pdf'));
  });

  it('returns a signed link by default, without fetching the PDF', async () => {
    await expect(handler({ access_key: 'k' }, ctx)).resolves.toEqual({
      invoice_id: 'invoice-1',
      access_key: 'k',
      download_url: 'https://storage.example.test/signed',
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
    expect(getPdf).not.toHaveBeenCalled();
  });

  it('keeps returning base64 with inline: true', async () => {
    await expect(
      handler({ access_key: 'k', inline: true }, ctx),
    ).resolves.toEqual({
      invoice_id: 'invoice-1',
      access_key: 'k',
      pdf_base64: Buffer.from('pdf').toString('base64'),
    });
    expect(getDownloadUrl).not.toHaveBeenCalled();
  });

  it('fails for an unknown access key', async () => {
    findByAccessKeyAndTenantId.mockResolvedValue(null);
    await expect(handler({ access_key: 'k' }, ctx)).rejects.toThrow(
      /not found/,
    );
  });

  it('resolves an NFS-e by invoice_id, in the tenant and environment of the caller', async () => {
    await expect(
      handler({ invoice_id: INVOICE_ID }, ctx),
    ).resolves.toMatchObject({ invoice_id: INVOICE_ID, access_key: 'key-50' });
    expect(findByIdAndTenantId).toHaveBeenCalledWith(
      INVOICE_ID,
      'tenant-1',
      'test',
    );
    expect(findByAccessKeyAndTenantId).not.toHaveBeenCalled();
    expect(getDownloadUrl).toHaveBeenCalledWith(
      INVOICE_ID,
      'tenant-1',
      'pdf',
      'test',
    );
  });

  it('fails when neither invoice_id nor access_key is sent', async () => {
    await expect(handler({}, ctx)).rejects.toThrow(
      'send invoice_id or access_key',
    );
  });
});
