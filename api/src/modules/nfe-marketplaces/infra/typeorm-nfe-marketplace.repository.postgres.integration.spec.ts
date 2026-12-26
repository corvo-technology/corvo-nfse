import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import { RlsConnectionScopeService } from '@/infra/database/rls-connection-scope.service';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmNfeMarketplaceRepository } from './typeorm-nfe-marketplace.repository';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('RLS integration requires a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `nfemkt_test_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const tenantA = randomUUID(),
  tenantB = randomUUID();
const companyA = randomUUID(),
  companyB = randomUUID();

const tiktok = {
  name: 'TikTok Shop',
  cnpj: '11222333000181',
  storeId: 'minha-loja',
};

describePostgres('TypeOrmNfeMarketplaceRepository (RLS integration)', () => {
  let admin: DataSource;
  let runtime: DataSource;
  let repository: TypeOrmNfeMarketplaceRepository;
  const table = (name: string) => `"${schema}"."${name}"`;

  beforeAll(async () => {
    admin = new DataSource(
      createTypeOrmOptions({ url: url!, schema, ssl: false, logging: false }),
    );
    await admin.initialize();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await admin.runMigrations();
    await admin.query(`INSERT INTO ${table('tenants')} (id) VALUES ($1),($2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(
      `INSERT INTO ${table('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Fixture','11222333000181','test'),($3,$4,'Other','11222333000182','test')`,
      [companyA, tenantA, companyB, tenantB],
    );
    const password = randomBytes(24).toString('hex');
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOINHERIT`,
    );
    const [owner]: Array<{ role: string }> = await admin.query(
      'SELECT current_user AS role',
    );
    for (let index = 0; index < 2; index++)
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
    repository = new TypeOrmNfeMarketplaceRepository(runtime);
  }, 60000);

  afterEach(async () => {
    await admin.query(`DELETE FROM ${table('nfe_marketplaces')}`);
  });

  afterAll(async () => {
    if (runtime?.isInitialized) await runtime.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.destroy();
    }
  });

  it('saves, lists and deletes a marketplace', async () => {
    const saved = await repository.save(companyA, tenantA, tiktok);
    expect(saved).toMatchObject({ ...tiktok, companyId: companyA });
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([saved]);
    await expect(repository.delete(saved.id, companyA, tenantA)).resolves.toBe(
      true,
    );
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([]);
  });

  it('updates the marketplace saved with the same CNPJ instead of repeating it', async () => {
    const first = await repository.save(companyA, tenantA, tiktok);
    const again = await repository.save(companyA, tenantA, {
      ...tiktok,
      name: 'TikTok',
      storeId: 'outra-loja',
    });
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ name: 'TikTok', storeId: 'outra-loja' });
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([again]);
  });

  it('refuses a CNPJ that is not 14 characters (database check)', async () => {
    await expect(
      repository.save(companyA, tenantA, { ...tiktok, cnpj: '1122233300018' }),
    ).rejects.toMatchObject({ driverError: { code: '23514' } });
  });

  it('never shows or removes a marketplace of another tenant', async () => {
    const mine = await repository.save(companyA, tenantA, tiktok);
    await repository.save(companyB, tenantB, tiktok);
    await expect(repository.list(companyA, tenantB)).resolves.toEqual([]);
    await expect(repository.delete(mine.id, companyA, tenantB)).resolves.toBe(
      false,
    );
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([mine]);
  });

  it('rejects raw SQL that reads or writes across tenants through the runtime role', async () => {
    await repository.save(companyB, tenantB, tiktok);
    await runWithTenant(tenantA, async () => {
      const rows: unknown[] = await runtime.query(
        `SELECT id FROM ${table('nfe_marketplaces')}`,
      );
      expect(rows).toEqual([]);
      await expect(
        runtime.query(
          `INSERT INTO ${table('nfe_marketplaces')} (tenant_id,company_id,name,cnpj,store_id) VALUES ($1,$2,'x','11222333000181','loja')`,
          [tenantB, companyB],
        ),
      ).rejects.toMatchObject({ driverError: { code: '42501' } });
    });
  });
});
