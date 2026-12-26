import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import { RlsConnectionScopeService } from '@/infra/database/rls-connection-scope.service';
import {
  runWithTenant,
  runWithoutDatabaseScope,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import { DownloadLinkService, type NoteRef } from '../download-link.service';
import { hashDownloadToken } from '../download-token';
import { DownloadLinkRepository } from './download-link.repository';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('RLS integration requires a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `dllinks_test_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const tenantA = randomUUID();
const tenantB = randomUUID();

const tokenOf = (address: string): string =>
  /\/d\/([A-Za-z0-9_-]{43})/.exec(address)![1];

describePostgres('download links (RLS integration)', () => {
  let admin: DataSource;
  let runtime: DataSource;
  let service: DownloadLinkService;
  const table = `"${schema}"."invoice_download_links"`;
  const note = (tenantId: string, invoiceId = randomUUID()): NoteRef => ({
    tenantId,
    environment: 'live',
    kind: 'nfse',
    invoiceId,
  });

  beforeAll(async () => {
    admin = new DataSource(
      createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
    );
    await admin.initialize();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.runMigrations();
    await admin.query(
      `INSERT INTO "${schema}"."tenants" (id) VALUES ($1),($2)`,
      [tenantA, tenantB],
    );
    const password = randomBytes(24).toString('hex');
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
    );
    const [owner]: Array<{ role: string }> = await admin.query(
      'SELECT current_user AS role',
    );
    execFileSync(
      'psql',
      [
        url!,
        '-w',
        '-v',
        `runtime_role=${role}`,
        '-v',
        `migration_role=${owner.role}`,
        '-v',
        `app_schema=${schema}`,
        '-f',
        resolve(process.cwd(), 'scripts/provision-runtime-role.sql'),
      ],
      { stdio: 'pipe' },
    );
    const runtimeUrl = new URL(url!);
    runtimeUrl.username = role;
    runtimeUrl.password = password;
    const options = createTypeOrmOptions({
      url: runtimeUrl.toString(),
      schema,
      ssl: false,
      logging: false,
    });
    runtime = new DataSource({
      ...options,
      extra: { ...options.extra, max: 1 },
    });
    await runtime.initialize();
    installRlsConnectionScope(runtime);
    await new RlsConnectionScopeService(runtime).onModuleInit();
    const secretsEncryptionKey = randomBytes(32).toString('base64');
    const config = {
      get: (key: string) =>
        key === 'PUBLIC_API_URL' ? 'https://api.corvo.test' : undefined,
      getOrThrow: () => ({ secretsEncryptionKey }),
    } as unknown as ConfigService;
    service = new DownloadLinkService(
      new DownloadLinkRepository(
        new TypeOrmRepositoryHelper(runtime, new TypeOrmTransactionContext()),
      ),
      new SecretsCipherService(config),
      config,
    );
  }, 60000);

  afterEach(async () => {
    await admin.query(`DELETE FROM ${table}`);
  });

  afterAll(async () => {
    if (runtime?.isInitialized) await runtime.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.destroy();
    }
  });

  it('makes one link per note, keeps only the hash and the encrypted token, and gives the same address again', async () => {
    const ref = note(tenantA);
    const first = await service.urlsFor(ref);
    const again = await service.urlsFor(ref);
    expect(again).toEqual(first);
    expect(first.pdf).toBe(`${first.page}/pdf`);
    expect(first.xml).toBe(`${first.page}/xml`);
    const token = tokenOf(first.page);
    const rows: Array<{ token_hash: string; token_ciphertext: string }> =
      await admin.query(
        `SELECT token_hash, token_ciphertext FROM ${table} WHERE invoice_id = $1`,
        [ref.invoiceId],
      );
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toBe(hashDownloadToken(token));
    expect(rows[0].token_ciphertext).not.toContain(token);
  });

  it('resolves a token with no workspace in scope, and an unknown or malformed one to nothing', async () => {
    const ref = note(tenantA);
    const token = tokenOf((await service.urlsFor(ref)).page);
    const found = await runWithoutDatabaseScope(() => service.resolve(token));
    expect(found).toMatchObject({
      tenantId: tenantA,
      invoiceId: ref.invoiceId,
      kind: 'nfse',
      environment: 'live',
    });
    expect(await service.resolve('A'.repeat(43))).toBeNull();
    expect(await service.resolve('short')).toBeNull();
  });

  it('keeps the rows of a workspace away from another one (RLS), and from a request with no scope', async () => {
    const ref = note(tenantA);
    await service.urlsFor(ref);
    const visible = (tenantId: string) =>
      runWithTenant(tenantId, () =>
        runtime.query(`SELECT 1 FROM ${table} WHERE invoice_id = $1`, [
          ref.invoiceId,
        ]),
      );
    expect(await visible(tenantA)).toHaveLength(1);
    expect(await visible(tenantB)).toHaveLength(0);
    expect(
      await runWithoutDatabaseScope(() =>
        runtime.query(`SELECT 1 FROM ${table}`),
      ),
    ).toHaveLength(0);
    // The other workspace gets a link of its own for a note id it does not own.
    const other = await service.urlsFor({ ...ref, tenantId: tenantB });
    expect(other.page).not.toBe((await service.urlsFor(ref)).page);
  });

  it('replaces the link: the old token stops resolving, a new one is made, the revoked row stays', async () => {
    const ref = note(tenantA);
    const old = tokenOf((await service.urlsFor(ref)).page);
    await service.revoke(ref);
    expect(await service.resolve(old)).toBeNull();
    const fresh = tokenOf((await service.urlsFor(ref)).page);
    expect(fresh).not.toBe(old);
    expect(await service.resolve(fresh)).toMatchObject({
      invoiceId: ref.invoiceId,
    });
    const rows: Array<{ revoked_at: Date | null }> = await admin.query(
      `SELECT revoked_at FROM ${table} WHERE invoice_id = $1 ORDER BY created_at`,
      [ref.invoiceId],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].revoked_at).not.toBeNull();
    expect(rows[1].revoked_at).toBeNull();
  });

  it('ends with a single active link when two e-mails ask at the same time', async () => {
    const ref = note(tenantA);
    const [a, b] = await Promise.all([
      service.urlsFor(ref),
      service.urlsFor(ref),
    ]);
    expect(a.page).toBe(b.page);
    const [{ n }] = await admin.query(
      `SELECT count(*)::int AS n FROM ${table} WHERE invoice_id = $1 AND revoked_at IS NULL`,
      [ref.invoiceId],
    );
    expect(n).toBe(1);
  });
});
