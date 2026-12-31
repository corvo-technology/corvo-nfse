import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { IServiceFavoriteRepository } from '../domain/service-favorite';
import type {
  FavoriteChanges,
  FavoriteKind,
  FavoritePageRequest,
  FavoritePageRow,
  NewServiceFavorite,
  ProductStore,
  ServiceFavorite,
} from '../domain/service-favorite';
import { ServiceFavoriteOrmEntity } from './service-favorite.orm-entity';

interface Row {
  id: string;
  tenant_id: string;
  company_id: string;
  kind: string;
  label: string;
  description: string;
  service_code: string | null;
  amount_cents: number | null;
  municipality_code: string | null;
  code: string | null;
  gtin: string | null;
  ncm: string | null;
  cest: string | null;
  cfop: string | null;
  cfop_interstate: string | null;
  unit: string | null;
  unit_price: string | null;
  csosn: string | null;
  origin: number | null;
  created_at: Date;
}

const LABEL_MAX = 80;

/** The only columns an update may write. */
const COLUMNS: ReadonlyArray<readonly [keyof FavoriteChanges, string]> = [
  ['label', 'label'],
  ['description', 'description'],
  ['serviceCode', 'service_code'],
  ['amountCents', 'amount_cents'],
  ['municipalityCode', 'municipality_code'],
  ['code', 'code'],
  ['gtin', 'gtin'],
  ['ncm', 'ncm'],
  ['cest', 'cest'],
  ['cfop', 'cfop'],
  ['cfopInterstate', 'cfop_interstate'],
  ['unit', 'unit'],
  ['unitPrice', 'unit_price'],
  ['csosn', 'csosn'],
  ['origin', 'origin'],
];

/** Matches the expression of idx_service_favorites_product_code. */
const CODE_KEY = 'lower(btrim(code))';

/** `created_at` with microseconds, so a page never repeats or skips a row. */
const CREATED_KEY = `to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** UPDATE and DELETE ... RETURNING resolve to [rows, affected] in the pg driver. */
function returned<T>(result: unknown[]): T[] {
  return (Array.isArray(result[0]) ? result[0] : result) as T[];
}

@Injectable()
export class TypeOrmServiceFavoriteRepository implements IServiceFavoriteRepository {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Schema-qualified: production connections have no search_path. */
  private table(): string {
    return this.dataSource.getMetadata(ServiceFavoriteOrmEntity).tablePath;
  }

  list(
    companyId: string,
    tenantId: string,
    kind: FavoriteKind = 'service',
    code?: string,
  ): Promise<ServiceFavorite[]> {
    const order =
      kind === 'product' ? 'lower(description), id' : 'created_at, id';
    const params: unknown[] = [companyId, tenantId, kind];
    const byCode = this.codeFilter(code, params);
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<Row[]>(
        `SELECT * FROM ${this.table()} WHERE company_id = $1 AND tenant_id = $2 AND kind = $3${byCode} ORDER BY ${order}`,
        params,
      );
      return rows.map((row) => this.toDomain(row));
    });
  }

  listPage(
    companyId: string,
    tenantId: string,
    kind: FavoriteKind,
    page: FavoritePageRequest,
    code?: string,
  ): Promise<FavoritePageRow[]> {
    const product = kind === 'product';
    const column = product ? 'lower(description)' : 'created_at';
    const params: unknown[] = [companyId, tenantId, kind];
    let filter = this.codeFilter(code, params);
    if (page.after) {
      params.push(page.after.sort, page.after.id);
      const sort = `$${params.length - 1}${product ? '' : '::timestamptz'}`;
      filter += ` AND (${column}, id) > (${sort}, $${params.length}::uuid)`;
    }
    params.push(page.limit + 1);
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<
        Array<Row & { sort_key: string }>
      >(
        `SELECT *, ${product ? column : CREATED_KEY} AS sort_key FROM ${this.table()} WHERE company_id = $1 AND tenant_id = $2 AND kind = $3${filter} ORDER BY ${column}, id LIMIT $${params.length}`,
        params,
      );
      return rows.map((row) => ({
        favorite: this.toDomain(row),
        sort: row.sort_key,
      }));
    });
  }

  findProductsByCodes(
    companyId: string,
    tenantId: string,
    codes: string[],
  ): Promise<ServiceFavorite[]> {
    return runWithTenant(tenantId, () =>
      this.byCodes(this.dataSource.manager, companyId, tenantId, codes),
    );
  }

  findById(
    id: string,
    companyId: string,
    tenantId: string,
  ): Promise<ServiceFavorite | null> {
    return runWithTenant(tenantId, () =>
      this.one(this.dataSource.manager, 'id = $3', [companyId, tenantId, id]),
    );
  }

  create(
    companyId: string,
    tenantId: string,
    input: NewServiceFavorite,
  ): Promise<ServiceFavorite> {
    if (input.kind === 'product')
      return this.withProductLock(companyId, tenantId, (products) =>
        products.save(input),
      );
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<Row[]>(
        `INSERT INTO ${this.table()} (tenant_id, company_id, label, description, service_code, amount_cents, municipality_code) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          tenantId,
          companyId,
          input.label,
          input.description,
          input.serviceCode ?? null,
          input.amountCents ?? null,
          input.municipalityCode ?? null,
        ],
      );
      return this.toDomain(rows[0]);
    });
  }

  updateService(
    id: string,
    companyId: string,
    tenantId: string,
    changes: FavoriteChanges,
  ): Promise<ServiceFavorite | null> {
    return runWithTenant(tenantId, () =>
      this.write(
        this.dataSource.manager,
        'service',
        id,
        companyId,
        tenantId,
        changes,
      ),
    );
  }

  withProductLock<T>(
    companyId: string,
    tenantId: string,
    work: (products: ProductStore) => Promise<T>,
  ): Promise<T> {
    return runWithTenant(tenantId, () =>
      this.dataSource.transaction(async (manager) => {
        // One product write per company at a time; released at commit or rollback.
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`service_favorites:product:${companyId}`],
        );
        return work(this.productStore(manager, companyId, tenantId));
      }),
    );
  }

  private productStore(
    manager: EntityManager,
    companyId: string,
    tenantId: string,
  ): ProductStore {
    const scope = [companyId, tenantId];
    return {
      count: async () => {
        const [row] = await manager.query<Array<{ total: string }>>(
          `SELECT count(*) AS total FROM ${this.table()} WHERE company_id = $1 AND tenant_id = $2 AND kind = 'product'`,
          scope,
        );
        return Number(row.total);
      },
      findById: (id) =>
        this.one(manager, `kind = 'product' AND id = $3`, [...scope, id]),
      findByDescription: (description) =>
        this.one(
          manager,
          `kind = 'product' AND lower(description) = lower($3)`,
          [...scope, description],
        ),
      findByCodes: (codes) => this.byCodes(manager, companyId, tenantId, codes),
      save: (input) => this.saveProduct(manager, companyId, tenantId, input),
      update: (id, changes) =>
        this.write(manager, 'product', id, companyId, tenantId, changes),
    };
  }

  private codeFilter(code: string | undefined, params: unknown[]): string {
    if (code === undefined) return '';
    params.push(code);
    return ` AND code <> '' AND ${CODE_KEY} = lower(btrim($${params.length}))`;
  }

  private async one(
    manager: EntityManager,
    where: string,
    params: unknown[],
  ): Promise<ServiceFavorite | null> {
    const rows = await manager.query<Row[]>(
      `SELECT * FROM ${this.table()} WHERE company_id = $1 AND tenant_id = $2 AND ${where}`,
      params,
    );
    return rows[0] ? this.toDomain(rows[0]) : null;
  }

  private async byCodes(
    manager: EntityManager,
    companyId: string,
    tenantId: string,
    codes: string[],
  ): Promise<ServiceFavorite[]> {
    const wanted = codes.filter((code) => code.trim() !== '');
    if (wanted.length === 0) return [];
    const rows = await manager.query<Row[]>(
      `SELECT * FROM ${this.table()} WHERE company_id = $1 AND tenant_id = $2 AND kind = 'product' AND code <> ''
         AND ${CODE_KEY} IN (SELECT lower(btrim(wanted)) FROM unnest($3::text[]) AS wanted)
       ORDER BY ${CODE_KEY}, lower(description), id`,
      [companyId, tenantId, wanted],
    );
    return rows.map((row) => this.toDomain(row));
  }

  private async write(
    manager: EntityManager,
    kind: FavoriteKind,
    id: string,
    companyId: string,
    tenantId: string,
    changes: FavoriteChanges,
  ): Promise<ServiceFavorite | null> {
    const params: unknown[] = [companyId, tenantId, id, kind];
    const sets: string[] = [];
    for (const [field, column] of COLUMNS) {
      const value = changes[field];
      if (value === undefined) continue;
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    }
    const where =
      'company_id = $1 AND tenant_id = $2 AND id = $3 AND kind = $4';
    if (sets.length === 0) {
      const rows = await manager.query<Row[]>(
        `SELECT * FROM ${this.table()} WHERE ${where}`,
        params,
      );
      return rows[0] ? this.toDomain(rows[0]) : null;
    }
    const result = await manager.query<unknown[]>(
      `UPDATE ${this.table()} SET ${sets.join(', ')} WHERE ${where} RETURNING *`,
      params,
    );
    const [row] = returned<Row>(result);
    return row ? this.toDomain(row) : null;
  }

  private async saveProduct(
    manager: EntityManager,
    companyId: string,
    tenantId: string,
    input: NewServiceFavorite,
  ): Promise<ServiceFavorite> {
    const rows = await manager.query<Row[]>(
      `INSERT INTO ${this.table()} (tenant_id, company_id, kind, label, description, code, gtin, ncm, cest, cfop, unit, unit_price, csosn, origin, cfop_interstate)
       VALUES ($1, $2, 'product', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (company_id, (lower(description))) WHERE kind = 'product' DO UPDATE SET
         label = EXCLUDED.label, code = EXCLUDED.code, gtin = EXCLUDED.gtin, ncm = EXCLUDED.ncm, cest = EXCLUDED.cest,
         cfop = EXCLUDED.cfop, unit = EXCLUDED.unit, unit_price = EXCLUDED.unit_price, csosn = EXCLUDED.csosn, origin = EXCLUDED.origin,
         cfop_interstate = EXCLUDED.cfop_interstate
       RETURNING *`,
      [
        tenantId,
        companyId,
        input.description.slice(0, LABEL_MAX),
        input.description,
        input.code ?? '',
        input.gtin ?? null,
        input.ncm ?? null,
        input.cest ?? null,
        input.cfop ?? null,
        input.unit ?? 'UN',
        input.unitPrice ?? null,
        input.csosn ?? null,
        input.origin ?? null,
        input.cfopInterstate ?? null,
      ],
    );
    return this.toDomain(rows[0]);
  }

  delete(id: string, companyId: string, tenantId: string): Promise<boolean> {
    return runWithTenant(tenantId, async () => {
      const rows = await this.dataSource.manager.query<Array<{ id: string }>>(
        `DELETE FROM ${this.table()} WHERE id = $1 AND company_id = $2 AND tenant_id = $3 RETURNING id`,
        [id, companyId, tenantId],
      );
      return returned(rows).length > 0;
    });
  }

  private toDomain(row: Row): ServiceFavorite {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      companyId: row.company_id,
      kind: row.kind === 'product' ? 'product' : 'service',
      label: row.label,
      description: row.description,
      serviceCode: row.service_code,
      amountCents: row.amount_cents,
      municipalityCode: row.municipality_code,
      code: row.code,
      gtin: row.gtin,
      ncm: row.ncm,
      cest: row.cest,
      cfop: row.cfop,
      cfopInterstate: row.cfop_interstate,
      unit: row.unit,
      unitPrice: row.unit_price === null ? null : Number(row.unit_price),
      csosn: row.csosn,
      origin: row.origin,
      createdAt: row.created_at,
    };
  }
}
