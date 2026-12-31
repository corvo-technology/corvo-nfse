import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';
import { createTypeOrmOptions } from '@/infra/database/typeorm.options';
import { installRlsConnectionScope } from '@/infra/database/rls-connection-scope';
import { RlsConnectionScopeService } from '@/infra/database/rls-connection-scope.service';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmServiceFavoriteRepository } from './typeorm-service-favorite.repository';
import { ServiceFavoritesService } from '../application/service-favorites.service';
import { ServiceFavoritesController } from '../http/service-favorites.controller';
import { CreateServiceFavoriteDto } from '../http/service-favorites.dto';
import { validateDto } from '@/shared/http/validate-dto';
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';

const url = process.env.MIGRATION_TEST_DATABASE_URL;
if (
  url &&
  (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) ||
    !new URL(url).pathname.endsWith('_test'))
)
  throw new Error('RLS integration requires a local _test database');
const describePostgres = url ? describe : describe.skip;
const schema = `sfav_test_${randomUUID().replaceAll('-', '')}`;
const role = `${schema}_runtime`;
const tenantA = randomUUID(),
  tenantB = randomUUID();
const companyA = randomUUID(),
  companyB = randomUUID(),
  companyC = randomUUID();

const input = {
  label: 'Mensalidade',
  description: 'Consultoria mensal',
  serviceCode: '010101',
  amountCents: 15000,
  municipalityCode: '3550308',
};

describePostgres('TypeOrmServiceFavoriteRepository (RLS integration)', () => {
  let admin: DataSource;
  let runtime: DataSource;
  let repository: TypeOrmServiceFavoriteRepository;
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
    repository = new TypeOrmServiceFavoriteRepository(runtime);
  }, 60000);

  afterEach(async () => {
    await admin.query(`DELETE FROM ${table('service_favorites')}`);
    await admin.query(`DELETE FROM ${table('nfse_companies')} WHERE id = $1`, [
      companyC,
    ]);
  });

  afterAll(async () => {
    if (runtime?.isInitialized) await runtime.destroy();
    if (admin?.isInitialized) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.query(`DROP ROLE IF EXISTS "${role}"`);
      await admin.destroy();
    }
  });

  it('creates, lists and deletes a favorite', async () => {
    const created = await repository.create(companyA, tenantA, input);
    expect(created).toMatchObject({
      ...input,
      tenantId: tenantA,
      companyId: companyA,
    });
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([
      created,
    ]);
    await expect(
      repository.delete(created.id, companyA, tenantA),
    ).resolves.toBe(true);
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([]);
  });

  it('never shows or removes another tenant favorite', async () => {
    const mine = await repository.create(companyA, tenantA, input);
    await repository.create(companyB, tenantB, { ...input, label: 'Outra' });

    expect(await repository.list(companyA, tenantA)).toHaveLength(1);
    // The same company id read as another tenant sees nothing (RLS plus predicate).
    await expect(repository.list(companyA, tenantB)).resolves.toEqual([]);
    await expect(repository.delete(mine.id, companyA, tenantB)).resolves.toBe(
      false,
    );
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([mine]);
  });

  const product = {
    kind: 'product' as const,
    label: 'Camiseta algodão',
    description: 'Camiseta algodão',
    code: 'CAM-1',
    ncm: '61091000',
    cfop: '5102',
    unit: 'UN',
    unitPrice: 49.9,
  };

  it('keeps services and products apart, and the same product description updates it', async () => {
    const service = await repository.create(companyA, tenantA, input);
    const first = await repository.create(companyA, tenantA, product);
    expect(first).toMatchObject({
      kind: 'product',
      serviceCode: null,
      ncm: '61091000',
      unitPrice: 49.9,
      code: 'CAM-1',
      unit: 'UN',
    });
    const again = await repository.create(companyA, tenantA, {
      ...product,
      description: 'CAMISETA ALGODÃO',
      unitPrice: 59.9,
      csosn: '102',
    });
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ unitPrice: 59.9, csosn: '102' });
    await expect(
      repository.list(companyA, tenantA, 'product'),
    ).resolves.toEqual([again]);
    await expect(repository.list(companyA, tenantA)).resolves.toEqual([
      service,
    ]);
    // The same description in another company is another product.
    await admin.query(
      `INSERT INTO ${table('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Third','11222333000183','test')`,
      [companyC, tenantA],
    );
    const other = await repository.create(companyC, tenantA, product);
    expect(other.id).not.toBe(first.id);
    await expect(repository.delete(first.id, companyA, tenantA)).resolves.toBe(
      true,
    );
  });

  it('never shows or removes a product of another tenant', async () => {
    const mine = await repository.create(companyA, tenantA, product);
    await repository.create(companyB, tenantB, product);
    await expect(
      repository.list(companyA, tenantB, 'product'),
    ).resolves.toEqual([]);
    await expect(repository.delete(mine.id, companyA, tenantB)).resolves.toBe(
      false,
    );
    await expect(
      repository.list(companyA, tenantA, 'product'),
    ).resolves.toEqual([mine]);
  });

  describe('product registry', () => {
    let service: ServiceFavoritesService;
    beforeAll(() => {
      service = new ServiceFavoritesService(repository);
    });
    const item = (description: string, code = '') => ({
      ...product,
      description,
      label: description,
      code,
    });
    const codeTaken = { response: { code: 'PRODUCT_CODE_TAKEN' } };
    /** Older data: written before the code had to be unique. */
    const legacy = (description: string, code: string) =>
      admin.query(
        `INSERT INTO ${table('service_favorites')} (tenant_id,company_id,kind,label,description,code,ncm,unit_price) VALUES ($1,$2,'product',$3::text,$3::text,$4,'61091000',1)`,
        [tenantA, companyA, description, code],
      );

    it('refuses a repeated code in any case, ignores an empty one, per company', async () => {
      await service.create(companyA, tenantA, item('Um', 'AbC'));
      await expect(
        service.create(companyA, tenantA, item('Dois', ' abc ')),
      ).rejects.toMatchObject(codeTaken);
      await service.create(companyA, tenantA, item('Três'));
      await service.create(companyA, tenantA, item('Quatro'));
      await expect(
        service.create(companyB, tenantB, item('Um', 'ABC')),
      ).resolves.toMatchObject({ code: 'ABC' });
      await expect(
        repository.list(companyA, tenantA, 'product'),
      ).resolves.toHaveLength(3);
    });

    it('two saves of the same code at once: only one wins', async () => {
      // A second connection, so the two transactions really overlap.
      const options = runtime.options as PostgresConnectionOptions;
      const pool = new DataSource({
        ...options,
        extra: { ...(options.extra as object), max: 4 },
      });
      await pool.initialize();
      installRlsConnectionScope(pool);
      const concurrent = new ServiceFavoritesService(
        new TypeOrmServiceFavoriteRepository(pool),
      );
      try {
        for (let round = 0; round < 5; round++) {
          const results = await Promise.allSettled(
            ['a', 'b', 'c', 'd'].map((name) =>
              concurrent.create(
                companyA,
                tenantA,
                item(`${name}-${round}`, `R${round}`),
              ),
            ),
          );
          expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(
            1,
          );
          for (const result of results)
            if (result.status === 'rejected')
              expect(result.reason).toMatchObject(codeTaken);
        }
      } finally {
        await pool.destroy();
      }
    });

    it('finds by code, returning every product of a repeated one', async () => {
      await legacy('Antigo A', 'DUP');
      await legacy('Antigo B', 'dup');
      await legacy('Sem código', '');
      await service.create(companyA, tenantA, item('Outro', 'X-1'));
      await service.create(companyB, tenantB, item('Alheio', 'DUP'));
      const found = await service.findProductsByCodes(companyA, tenantA, [
        'Dup',
        'x-1',
        '',
        'nada',
      ]);
      expect(found.map((p) => p.description)).toEqual([
        'Antigo A',
        'Antigo B',
        'Outro',
      ]);
      await expect(
        service.list(companyA, tenantA, 'product', 'DUP'),
      ).resolves.toHaveLength(2);
      await expect(
        service.findProductsByCodes(companyA, tenantB, ['DUP']),
      ).resolves.toEqual([]);
      await expect(
        service.findProductsByCodes(companyA, tenantA, []),
      ).resolves.toEqual([]);
    });

    it('pages products and services without repeating a row', async () => {
      for (const name of ['b', 'A', 'c'])
        await service.create(companyA, tenantA, item(name));
      for (let n = 0; n < 3; n++)
        await repository.create(companyA, tenantA, input);
      for (const kind of ['product', 'service'] as const) {
        const seen: string[] = [];
        let cursor: string | undefined;
        do {
          const page = await service.listPage(companyA, tenantA, kind, {
            limit: 2,
            cursor,
          });
          seen.push(...page.data.map((f) => f.id));
          cursor = page.pagination.nextCursor ?? undefined;
        } while (cursor);
        const all = await service.list(companyA, tenantA, kind);
        expect(seen).toEqual(all.map((f) => f.id));
      }
      const first = await service.listPage(companyA, tenantA, 'product', {
        limit: 1,
      });
      await expect(
        service.listPage(companyA, tenantA, 'service', {
          cursor: first.pagination.nextCursor!,
        }),
      ).rejects.toMatchObject({ response: { code: 'ERROR_INVALID_CURSOR' } });
    });

    it('edits a product: null clears, what is left out stays', async () => {
      const created = await service.create(companyA, tenantA, {
        ...item('Editar', 'E-1'),
        cest: '2803800',
        cfopInterstate: '6102',
        csosn: '102',
        origin: 0,
      });
      const updated = await service.update(created.id, companyA, tenantA, {
        cest: null,
        cfop: null,
        csosn: null,
        unitPrice: 12.5,
        description: 'Editado',
      });
      expect(updated).toMatchObject({
        description: 'Editado',
        label: 'Editado',
        code: 'E-1',
        cest: null,
        cfop: null,
        csosn: null,
        cfopInterstate: '6102',
        origin: 0,
        unitPrice: 12.5,
      });
      await expect(
        service.update(created.id, companyA, tenantA, {}),
      ).resolves.toEqual(updated);
    });

    it('saves only the name, and keeps NCM and price until null clears them', async () => {
      const name = {
        kind: 'product' as const,
        label: 'Só o nome',
        description: 'Só o nome',
      };
      const created = await service.create(companyA, tenantA, name);
      expect(created).toMatchObject({ ncm: null, unitPrice: null });
      const saved = { ncm: '61091000', unitPrice: 9 };
      const find = () => repository.findById(created.id, companyA, tenantA);
      await service.update(created.id, companyA, tenantA, saved);
      await service.update(created.id, companyA, tenantA, { cfop: '5102' });
      await expect(find()).resolves.toMatchObject(saved);
      await service.create(companyA, tenantA, name);
      await expect(find()).resolves.toMatchObject(saved);
      await service.saveProducts(companyA, tenantA, [{ input: name }]);
      await expect(find()).resolves.toMatchObject(saved);
      const cleared = { ncm: null, unitPrice: null };
      await service.saveProducts(companyA, tenantA, [
        { input: { ...name, ...cleared } },
      ]);
      await expect(find()).resolves.toMatchObject(cleared);
      await service.update(created.id, companyA, tenantA, saved);
      await service.update(created.id, companyA, tenantA, cleared);
      await expect(find()).resolves.toMatchObject(cleared);
    });

    it('saved from a note (POST): what was not sent stays, null clears, a new one gets the defaults', async () => {
      const controller = new ServiceFavoritesController(service, {
        findById: () => Promise.resolve({}),
      } as unknown as CompanyService);
      const request = {
        authContext: { activeTenantId: tenantA },
      } as unknown as RequestWithAuthContext;
      const post = async (body: Record<string, unknown>) =>
        (
          await controller.create(
            companyA,
            await validateDto(CreateServiceFavoriteDto, {
              kind: 'product',
              ...body,
            }),
            request,
          )
        ).data;
      const stored = {
        code: 'A1',
        gtin: '7890000000017',
        cest: '2800100',
        cfop: '5405',
        unit: 'CX',
        csosn: '500',
        origin: 0,
      };
      const created = await post({
        description: 'Perfume',
        ncm: '33030010',
        ...stored,
      });
      // What the note screen sends for an item of a sale to another state.
      const fromNote = {
        description: 'PERFUME',
        ncm: '33030020',
        cfopInterstate: '6404',
        unitPrice: 20,
      };
      await expect(post(fromNote)).resolves.toMatchObject({
        ...stored,
        id: created.id,
        ncm: '33030020',
        cfopInterstate: '6404',
        unitPrice: 20,
      });
      await expect(
        post({
          description: 'Perfume',
          code: null,
          gtin: null,
          cest: null,
          cfop: null,
          unit: null,
          csosn: null,
          origin: null,
        }),
      ).resolves.toMatchObject({
        id: created.id,
        code: '',
        gtin: null,
        cest: null,
        cfop: null,
        unit: 'UN',
        csosn: null,
        origin: null,
        ncm: '33030020',
      });
      await expect(post({ description: 'Novo' })).resolves.toMatchObject({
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

    it('edit: 404 outside the tenant or company, 409 on a taken code or name', async () => {
      const mine = await service.create(companyA, tenantA, item('Meu', 'M'));
      await service.create(companyA, tenantA, item('Outro', 'O'));
      await admin.query(
        `INSERT INTO ${table('nfse_companies')} (id,tenant_id,legal_name,tax_id,environment) VALUES ($1,$2,'Third','11222333000183','test')`,
        [companyC, tenantA],
      );
      for (const [company, tenant] of [
        [companyA, tenantB],
        [companyC, tenantA],
        [companyB, tenantB],
      ])
        await expect(
          service.update(mine.id, company, tenant, { unitPrice: 1 }),
        ).rejects.toMatchObject({ status: 404 });
      await expect(
        service.update(mine.id, companyA, tenantA, { code: 'o' }),
      ).rejects.toMatchObject(codeTaken);
      await expect(
        service.update(mine.id, companyA, tenantA, { description: 'OUTRO' }),
      ).rejects.toMatchObject({
        response: { code: 'PRODUCT_DESCRIPTION_TAKEN' },
      });
      await expect(
        repository.findById(mine.id, companyA, tenantA),
      ).resolves.toEqual(mine);
    });

    it('lets older repeated codes be saved and fixed', async () => {
      await legacy('Antigo A', 'DUP');
      await legacy('Antigo B', 'DUP');
      const [first] = await service.list(companyA, tenantA, 'product', 'dup');
      await service.update(first.id, companyA, tenantA, {
        code: 'DUP',
        unitPrice: 2,
      });
      await service.update(first.id, companyA, tenantA, { code: 'NOVO' });
      await expect(
        service.list(companyA, tenantA, 'product', 'DUP'),
      ).resolves.toHaveLength(1);
    });

    it('edits a service', async () => {
      const created = await repository.create(companyA, tenantA, input);
      await expect(
        service.update(created.id, companyA, tenantA, {
          label: 'Nova',
          amountCents: null,
        }),
      ).resolves.toMatchObject({
        label: 'Nova',
        amountCents: null,
        serviceCode: '010101',
      });
    });

    it('batch: matches by code, then description, and saves the good rows', async () => {
      const byCode = await service.create(companyA, tenantA, {
        ...item('Por código', 'C-1'),
        cfopInterstate: '6102',
        gtin: '7891234567895',
      });
      const byName = await service.create(companyA, tenantA, item('Por nome'));
      await service.create(companyA, tenantA, item('Com outro código', 'Z'));
      await legacy('Antigo A', 'DUP');
      await legacy('Antigo B', 'DUP');
      const row = (description: string, code?: string) => ({
        input: {
          kind: 'product' as const,
          label: description,
          description,
          code,
          ncm: '61091000',
          unitPrice: 7,
        },
      });
      const result = await service.saveProducts(companyA, tenantA, [
        row('Renomeado', 'c-1'),
        row('POR NOME', 'N-1'),
        row('Novo', 'NOVO'),
        row('Com outro código', 'W'),
        row('Qualquer', 'dup'),
        row('Antigo B', 'DUP'),
      ]);
      expect(result.results.map((r) => r.status)).toEqual([
        'updated',
        'updated',
        'created',
        'error',
        'error',
        'updated',
      ]);
      expect(result.results[0].id).toBe(byCode.id);
      expect(result.results[1].id).toBe(byName.id);
      expect(result.results[3].errors![0]).toMatchObject({
        field: 'description',
        code: 'ERROR_PRODUCT_DESCRIPTION_TAKEN',
      });
      expect(result.results[4].errors![0]).toMatchObject({
        field: 'code',
        code: 'ERROR_PRODUCT_CODE_AMBIGUOUS',
      });
      await expect(
        repository.findById(byCode.id, companyA, tenantA),
      ).resolves.toMatchObject({
        description: 'Renomeado',
        cfopInterstate: '6102',
        gtin: '7891234567895',
        cfop: '5102',
        unitPrice: 7,
      });
      await expect(
        repository.findById(byName.id, companyA, tenantA),
      ).resolves.toMatchObject({ code: 'N-1' });
    });
  });

  it('rejects raw SQL that reads or writes across tenants through the runtime role', async () => {
    await repository.create(companyB, tenantB, input);
    await runWithTenant(tenantA, async () => {
      const rows: unknown[] = await runtime.query(
        `SELECT id FROM ${table('service_favorites')}`,
      );
      expect(rows).toEqual([]);
      await expect(
        runtime.query(
          `INSERT INTO ${table('service_favorites')} (tenant_id,company_id,label,description,service_code) VALUES ($1,$2,'x','x','010101')`,
          [tenantB, companyB],
        ),
      ).rejects.toMatchObject({ driverError: { code: '42501' } });
    });
  });
});
