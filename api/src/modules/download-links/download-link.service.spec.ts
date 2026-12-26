import type { ConfigService } from '@nestjs/config';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import {
  DownloadLinkService,
  MAX_INVOICE_ATTACHMENTS_BYTES,
  linksAreLocalOnly,
  linksOrAttachments,
  type NoteRef,
} from './download-link.service';
import { hashDownloadToken } from './download-token';
import type {
  DownloadLinkRecord,
  DownloadLinkRepository,
} from './infra/download-link.repository';

const KEY = Buffer.alloc(32, 7).toString('base64');
const ref: NoteRef = {
  tenantId: 't1',
  environment: 'live',
  kind: 'nfce',
  invoiceId: 'i1',
};

function build(origin: string | null = 'https://api.corvo.tech/v1') {
  const rows: Array<DownloadLinkRecord & { revoked: boolean }> = [];
  const repo = {
    findActive: jest.fn((tenantId: string, kind: string, id: string) =>
      Promise.resolve(
        rows.find(
          (r) =>
            !r.revoked &&
            r.tenantId === tenantId &&
            r.kind === kind &&
            r.invoiceId === id,
        ) ?? null,
      ),
    ),
    insert: jest.fn((record: DownloadLinkRecord) => {
      rows.push({ ...record, revoked: false });
      return Promise.resolve(true);
    }),
    revokeActive: jest.fn((tenantId: string, kind: string, id: string) => {
      rows
        .filter(
          (r) =>
            r.tenantId === tenantId && r.kind === kind && r.invoiceId === id,
        )
        .forEach((r) => (r.revoked = true));
      return Promise.resolve();
    }),
    findActiveByTokenHash: jest.fn((hash: string) =>
      Promise.resolve(
        rows.find((r) => !r.revoked && r.tokenHash === hash) ?? null,
      ),
    ),
  };
  const config = {
    get: (key: string) =>
      key === 'PUBLIC_API_URL' ? (origin ?? undefined) : undefined,
    getOrThrow: () => ({ secretsEncryptionKey: KEY }),
  } as unknown as ConfigService;
  const service = new DownloadLinkService(
    repo as unknown as DownloadLinkRepository,
    new SecretsCipherService(config),
    config,
  );
  return { service, repo, rows };
}

describe('DownloadLinkService', () => {
  it('builds the three addresses on the API origin, outside /v1', async () => {
    const { service } = build();
    const urls = await service.urlsFor(ref);
    expect(urls.page).toMatch(
      /^https:\/\/api\.corvo\.tech\/d\/[A-Za-z0-9_-]{43}$/,
    );
    expect(urls.pdf).toBe(`${urls.page}/pdf`);
    expect(urls.xml).toBe(`${urls.page}/xml`);
  });

  it('stores the hash and the encrypted token, never the token', async () => {
    const { service, rows } = build();
    const token = (await service.urlsFor(ref)).page.split('/d/')[1];
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashDownloadToken(token));
    expect(rows[0].tokenCiphertext).not.toContain(token);
  });

  it('gives the same address to every later e-mail', async () => {
    const { service, rows } = build();
    const first = await service.urlsFor(ref);
    expect(await service.urlsFor(ref)).toEqual(first);
    expect(rows).toHaveLength(1);
  });

  it('replaces the link on revoke: the old token no longer opens, a new one is made', async () => {
    const { service } = build();
    const old = (await service.urlsFor(ref)).page.split('/d/')[1];
    await service.revoke(ref);
    expect(await service.resolve(old)).toBeNull();
    const fresh = (await service.urlsFor(ref)).page.split('/d/')[1];
    expect(fresh).not.toBe(old);
    expect(await service.resolve(fresh)).toMatchObject({
      tenantId: 't1',
      invoiceId: 'i1',
      kind: 'nfce',
    });
  });

  it('uses the link another process made first when the insert loses the race', async () => {
    const { service, repo, rows } = build();
    repo.insert.mockImplementationOnce((record: DownloadLinkRecord) => {
      rows.push({ ...record, tokenHash: 'other', revoked: false });
      return Promise.resolve(false);
    });
    const urls = await service.urlsFor(ref);
    expect(rows).toHaveLength(1);
    expect(urls.page).toContain('/d/');
  });

  it('does not search for a token that is not shaped like ours', async () => {
    const { service, repo } = build();
    expect(await service.resolve('nope')).toBeNull();
    expect(repo.findActiveByTokenHash).not.toHaveBeenCalled();
  });

  it('needs PUBLIC_API_URL to build the addresses', async () => {
    const { service } = build(null);
    await expect(service.urlsFor(ref)).rejects.toThrow('PUBLIC_API_URL');
  });
});

describe('linksAreLocalOnly', () => {
  it.each([
    'http://localhost:3000/d/t/pdf',
    'http://api.localhost:3000/d/t/pdf',
    'http://127.0.0.1:3000/d/t/pdf',
    'http://[::1]:3000/d/t/pdf',
    'http://0.0.0.0:3000/d/t/pdf',
    'http://host.docker.internal:3000/d/t/pdf',
  ])('%s only opens on this machine', (pdf) => {
    expect(linksAreLocalOnly({ pdf })).toBe(true);
  });

  it.each([
    'https://api.corvo.tech/d/t/pdf',
    'http://192.168.0.10:3000/d/t/pdf',
    'not a url',
  ])('%s is not local', (pdf) => {
    expect(linksAreLocalOnly({ pdf })).toBe(false);
  });
});

describe('linksOrAttachments', () => {
  const local = {
    page: 'http://localhost:3000/d/t',
    pdf: 'http://localhost:3000/d/t/pdf',
    xml: 'http://localhost:3000/d/t/xml',
  };
  const remote = {
    page: 'https://api.corvo.tech/d/t',
    pdf: 'https://api.corvo.tech/d/t/pdf',
    xml: 'https://api.corvo.tech/d/t/xml',
  };
  const file = (bytes: number) => ({
    filename: 'nota.pdf',
    content: Buffer.alloc(bytes),
    contentType: 'application/pdf',
  });

  it('keeps the links of a public address and reads no file', async () => {
    const load = jest.fn();
    expect(await linksOrAttachments(remote, load)).toEqual({
      links: remote,
      attachments: [],
      tooLarge: false,
    });
    expect(load).not.toHaveBeenCalled();
  });

  it('attaches the files instead of links that only open on this machine', async () => {
    const files = [file(1000), file(200)];
    expect(await linksOrAttachments(local, async () => files)).toEqual({
      links: null,
      attachments: files,
      tooLarge: false,
    });
  });

  it('keeps the links when the files are over the limit or cannot be read', async () => {
    const big = async () => [file(MAX_INVOICE_ATTACHMENTS_BYTES), file(1)];
    expect(await linksOrAttachments(local, big)).toEqual({
      links: local,
      attachments: [],
      tooLarge: true,
    });
    expect(await linksOrAttachments(local, null)).toEqual({
      links: local,
      attachments: [],
      tooLarge: false,
    });
  });

  it('lets a failure to read the files through, so the e-mail job tries again later', async () => {
    const load = () => Promise.reject(new Error('DOCUMENTS_NOT_READY'));
    await expect(linksOrAttachments(local, load)).rejects.toThrow(
      'DOCUMENTS_NOT_READY',
    );
  });
});
