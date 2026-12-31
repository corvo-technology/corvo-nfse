import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { cursorScope, readKeysetCursor } from '@/shared/http/keyset-pagination';
import {
  CursorPage,
  encodeCursor,
  invalidCursor,
  normalizeLimit,
} from '@/shared/http/pagination';
import { IServiceFavoriteRepository } from '../domain/service-favorite';
import type {
  FavoriteChanges,
  FavoriteKind,
  NewServiceFavorite,
  ProductStore,
  ServiceFavorite,
} from '../domain/service-favorite';

export const MAX_FAVORITES_PER_COMPANY = 50;
export const MAX_PRODUCTS_PER_COMPANY = 5000;
export const PRODUCT_BATCH_MAX_ITEMS = 200;
export const PRODUCT_DESCRIPTION_MAX = 120;

const SERVICE_FIELDS = [
  'label',
  'description',
  'serviceCode',
  'amountCents',
  'municipalityCode',
] as const;
const PRODUCT_FIELDS = [
  'description',
  'code',
  'gtin',
  'ncm',
  'cest',
  'cfop',
  'cfopInterstate',
  'unit',
  'unitPrice',
  'csosn',
  'origin',
] as const;

export interface ProductRowError {
  field?: string;
  code: string;
  message: string;
}

/** A row of a batch: the validated product, or why it did not pass validation. */
export type ProductBatchRow =
  { input: NewServiceFavorite } | { errors: ProductRowError[] };

export interface ProductBatchRowResult {
  /** Position in the request, from 0. */
  index: number;
  status: 'created' | 'updated' | 'error';
  id?: string;
  errors?: ProductRowError[];
}

export interface ProductBatchResult {
  results: ProductBatchRowResult[];
  created: number;
  updated: number;
  errors: number;
}

const codeKey = (code: string | null | undefined): string =>
  (code ?? '').trim().toLowerCase();

const notFound = () =>
  new NotFoundException({
    code: 'SERVICE_FAVORITE_NOT_FOUND',
    message: 'Favorite not found',
  });

const invalid = (field: string, message: string) =>
  new BadRequestException({
    code: 'ERROR_VALIDATION',
    message,
    details: [{ field, code: 'invalid', message }],
  });

const descriptionTaken = () =>
  new ConflictException({
    code: 'PRODUCT_DESCRIPTION_TAKEN',
    message: 'Another product of the company already has this description',
  });

const productLimit = () =>
  new ConflictException({
    code: 'PRODUCT_FAVORITES_LIMIT',
    message: `A company can have up to ${MAX_PRODUCTS_PER_COMPANY} saved products`,
  });

/**
 * Refuses a code that another product has. A product keeps the code it already has, even when
 * older data repeats it, so that saving it again still works.
 */
async function assertCodeFree(
  products: ProductStore,
  code: string | null | undefined,
  current: ServiceFavorite | null,
): Promise<void> {
  const key = codeKey(code);
  if (!key || (current && codeKey(current.code) === key)) return;
  const others = await products.findByCodes([code as string]);
  if (others.some((product) => product.id !== current?.id))
    throw new ConflictException({
      code: 'PRODUCT_CODE_TAKEN',
      message: 'Another product of the company already has this code',
    });
}

/**
 * A field left out must not erase what the product with the same description has saved; null
 * clears it. Without a saved value, the code is '' (no code), the unit UN and the rest null.
 */
function keepingSaved(
  input: NewServiceFavorite,
  saved: ServiceFavorite | null,
): NewServiceFavorite {
  const value = <K extends (typeof PRODUCT_FIELDS)[number]>(field: K) =>
    (input[field] === undefined ? saved?.[field] : input[field]) ?? null;
  return {
    ...input,
    code: value('code') ?? '',
    gtin: value('gtin'),
    ncm: value('ncm'),
    cest: value('cest'),
    cfop: value('cfop'),
    cfopInterstate: value('cfopInterstate'),
    unit: value('unit') ?? 'UN',
    unitPrice: value('unitPrice'),
    csosn: value('csosn'),
    origin: value('origin'),
  };
}

function defined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as Partial<T>;
}

@Injectable()
export class ServiceFavoritesService {
  private readonly logger = new Logger(ServiceFavoritesService.name);

  constructor(private readonly favorites: IServiceFavoriteRepository) {}

  list(
    companyId: string,
    tenantId: string,
    kind: FavoriteKind = 'service',
    code?: string,
  ): Promise<ServiceFavorite[]> {
    return this.favorites.list(companyId, tenantId, kind, code);
  }

  async listPage(
    companyId: string,
    tenantId: string,
    kind: FavoriteKind,
    query: { limit?: unknown; cursor?: string; code?: string },
  ): Promise<CursorPage<ServiceFavorite>> {
    const limit = normalizeLimit(query.limit);
    const scope = {
      list: 'service-favorites',
      tenantId,
      companyId,
      kind,
      code: query.code ?? null,
    };
    const cursor = readKeysetCursor(query.cursor, scope);
    if (
      cursor &&
      (typeof cursor.sort !== 'string' ||
        (kind === 'service' && !Number.isFinite(Date.parse(cursor.sort))))
    )
      invalidCursor();
    const rows = await this.favorites.listPage(
      companyId,
      tenantId,
      kind,
      {
        limit,
        ...(cursor
          ? { after: { sort: cursor.sort as string, id: cursor.id } }
          : {}),
      },
      query.code,
    );
    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = page.at(-1);
    return new CursorPage(
      page.map((row) => row.favorite),
      {
        limit,
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeCursor({
                v: 1,
                scope: cursorScope(scope),
                sort: last.sort,
                id: last.favorite.id,
              })
            : null,
      },
    );
  }

  /** For automatic emission: several codes at once; a code may match more than one product. */
  findProductsByCodes(
    companyId: string,
    tenantId: string,
    codes: string[],
  ): Promise<ServiceFavorite[]> {
    return this.favorites.findProductsByCodes(companyId, tenantId, codes);
  }

  async create(
    companyId: string,
    tenantId: string,
    input: NewServiceFavorite,
  ): Promise<ServiceFavorite> {
    if (input.kind === 'product')
      return this.favorites.withProductLock(
        companyId,
        tenantId,
        async (products) => {
          // The same description updates the saved product, so it never counts as a new one.
          const same = await products.findByDescription(input.description);
          if (!same && (await products.count()) >= MAX_PRODUCTS_PER_COMPANY)
            throw productLimit();
          const product = keepingSaved(input, same);
          await assertCodeFree(products, product.code, same);
          return products.save(product);
        },
      );
    const existing = await this.favorites.list(companyId, tenantId, 'service');
    if (existing.length >= MAX_FAVORITES_PER_COMPANY)
      throw new ConflictException({
        code: 'SERVICE_FAVORITES_LIMIT',
        message: `A company can have up to ${MAX_FAVORITES_PER_COMPANY} favorite services`,
      });
    return this.favorites.create(companyId, tenantId, input);
  }

  /** Changes only the fields sent; null clears an optional one. */
  async update(
    id: string,
    companyId: string,
    tenantId: string,
    input: FavoriteChanges,
  ): Promise<ServiceFavorite> {
    const current = await this.favorites.findById(id, companyId, tenantId);
    if (!current) throw notFound();
    const changes = defined(input);
    const allowed: readonly string[] =
      current.kind === 'product' ? PRODUCT_FIELDS : SERVICE_FIELDS;
    const foreign = Object.keys(changes).find((key) => !allowed.includes(key));
    if (foreign)
      throw invalid(foreign, `${foreign} does not apply to a ${current.kind}`);
    if (current.kind === 'service') {
      const saved = await this.favorites.updateService(
        id,
        companyId,
        tenantId,
        changes,
      );
      if (!saved) throw notFound();
      return saved;
    }
    const { description } = changes;
    if (
      description !== undefined &&
      description.length > PRODUCT_DESCRIPTION_MAX
    )
      throw invalid(
        'description',
        `description of a product has up to ${PRODUCT_DESCRIPTION_MAX} characters`,
      );
    // A product always has a unit and a code column ('' means no code).
    if (changes.code === null) changes.code = '';
    if (changes.unit === null) changes.unit = 'UN';
    return this.favorites.withProductLock(
      companyId,
      tenantId,
      async (products) => {
        const product = await products.findById(id);
        if (!product) throw notFound();
        if (description !== undefined) {
          const same = await products.findByDescription(description);
          if (same && same.id !== id) throw descriptionTaken();
        }
        await assertCodeFree(products, changes.code, product);
        const saved = await products.update(id, withShortLabel(changes));
        if (!saved) throw notFound();
        return saved;
      },
    );
  }

  /** Each row is saved on its own: a bad one never stops the others. */
  async saveProducts(
    companyId: string,
    tenantId: string,
    rows: ProductBatchRow[],
  ): Promise<ProductBatchResult> {
    const results: ProductBatchRowResult[] = [];
    const codes = new Map<string, number>();
    const descriptions = new Map<string, number>();
    for (const [index, row] of rows.entries()) {
      if ('errors' in row) {
        results.push({ index, status: 'error', errors: row.errors });
        continue;
      }
      const code = codeKey(row.input.code);
      const description = row.input.description.toLowerCase();
      const repeated = code && codes.has(code) ? 'code' : undefined;
      const field =
        repeated ?? (descriptions.has(description) ? 'description' : undefined);
      if (field) {
        const first = repeated
          ? codes.get(code)
          : descriptions.get(description);
        results.push({
          index,
          status: 'error',
          errors: [
            {
              field,
              code: 'ERROR_PRODUCT_DUPLICATED_IN_BATCH',
              message: `Same ${field} as the item ${first} of this request`,
            },
          ],
        });
        continue;
      }
      try {
        const saved = await this.favorites.withProductLock(
          companyId,
          tenantId,
          (products) => this.saveRow(products, row.input),
        );
        results.push({ index, ...saved });
        // Only a saved row takes its code and name: a later one must not overwrite it.
        if (code) codes.set(code, index);
        descriptions.set(description, index);
      } catch (error) {
        results.push({
          index,
          status: 'error',
          errors: [this.rowError(error)],
        });
      }
    }
    const count = (status: ProductBatchRowResult['status']) =>
      results.filter((result) => result.status === status).length;
    return {
      results,
      created: count('created'),
      updated: count('updated'),
      errors: count('error'),
    };
  }

  /**
   * Matches the saved product by code, otherwise by description. A field left out of the row
   * keeps the saved value.
   */
  private async saveRow(
    products: ProductStore,
    input: NewServiceFavorite,
  ): Promise<{ status: 'created' | 'updated'; id: string }> {
    const code = codeKey(input.code);
    const byCode = code ? await products.findByCodes([input.code!]) : [];
    const same = await products.findByDescription(input.description);
    let target = byCode.length === 1 ? byCode[0] : undefined;
    if (byCode.length > 1) {
      target = byCode.find((product) => product.id === same?.id);
      if (!target)
        throw new ConflictException({
          code: 'PRODUCT_CODE_AMBIGUOUS',
          message:
            'More than one product has this code; change the code of the repeated ones first',
          field: 'code',
        });
    }
    if (target && same && same.id !== target.id) throw descriptionTaken();
    if (!target && same) {
      // Another code means another item: never replace a code by matching the description.
      if (code && codeKey(same.code)) throw descriptionTaken();
      target = same;
    }
    if (!target) {
      if ((await products.count()) >= MAX_PRODUCTS_PER_COMPANY)
        throw productLimit();
      const created = await products.save(input);
      return { status: 'created', id: created.id };
    }
    const { kind: _kind, ...changes } = input;
    await products.update(target.id, withShortLabel(defined(changes)));
    return { status: 'updated', id: target.id };
  }

  private rowError(error: unknown): ProductRowError {
    if (error instanceof HttpException && error.getStatus() < 500) {
      const body = error.getResponse() as {
        code: string;
        message: string;
        field?: string;
      };
      const field =
        body.field ??
        (body.code === 'PRODUCT_CODE_TAKEN'
          ? 'code'
          : body.code === 'PRODUCT_DESCRIPTION_TAKEN'
            ? 'description'
            : undefined);
      return {
        ...(field ? { field } : {}),
        code: `ERROR_${body.code}`,
        message: body.message,
      };
    }
    this.logger.error(
      'Failed to save a product of a batch',
      error instanceof Error ? error.stack : undefined,
    );
    return {
      code: 'ERROR_INTERNAL',
      message: 'The item could not be saved; send it again',
    };
  }

  async delete(id: string, companyId: string, tenantId: string): Promise<void> {
    const removed = await this.favorites.delete(id, companyId, tenantId);
    if (!removed) throw notFound();
  }
}

/** The label column is shorter than the description of a product. */
function withShortLabel(changes: FavoriteChanges): FavoriteChanges {
  return changes.description === undefined
    ? changes
    : { ...changes, label: changes.description.slice(0, 80) };
}
