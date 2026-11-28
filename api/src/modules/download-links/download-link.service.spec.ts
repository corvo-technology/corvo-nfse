import type { ConfigService } from '@nestjs/config';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import { DownloadLinkService, type NoteRef } from './download-link.service';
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
