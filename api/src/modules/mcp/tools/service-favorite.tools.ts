import { plainToInstance } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateIf,
  validate,
} from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import type { CompanyService } from '@/modules/company/application/company.service';
import type { ServiceFavoritesService } from '@/modules/service-favorites/application/service-favorites.service';
import {
  PRODUCT_BATCH_MAX_ITEMS,
  type ProductRowError,
} from '@/modules/service-favorites/application/service-favorites.service';
import { toProductRow } from '@/modules/service-favorites/http/product-row';
import { UpdateServiceFavoriteDto } from '@/modules/service-favorites/http/service-favorites.dto';
import type { ServiceFavorite } from '@/modules/service-favorites/domain/service-favorite';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

type Companies = Pick<CompanyService, 'findById'>;

export class ServiceFavoriteListInput {
  @IsUUID() company_id!: string;
  @IsOptional() @IsIn(['service', 'product']) kind?: 'service' | 'product';
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) code?: string;
}

const isService = (o: ServiceFavoriteCreateInput) => o.kind !== 'product';
const sentOnProduct = (o: ServiceFavoriteCreateInput, v: unknown) =>
  o.kind === 'product' && v !== undefined && v !== null;

export class ServiceFavoriteCreateInput {
  @IsUUID() company_id!: string;
  @IsOptional() @IsIn(['service', 'product']) kind?: 'service' | 'product';
  @ValidateIf(isService)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  label?: string;
  @IsString() @MinLength(1) @MaxLength(2000) description!: string;
  @ValidateIf(isService) @Matches(/^\d{6}$/) service_code?: string;
  @ValidateIf(sentOnProduct) @IsString() @MaxLength(60) code?: string;
  @ValidateIf(sentOnProduct)
  @Matches(/^\d{8}$|^\d{12,14}$/)
  gtin?: string | null;
  @ValidateIf(sentOnProduct) @Matches(/^\d{8}$/) ncm?: string | null;
  @ValidateIf(sentOnProduct) @Matches(/^\d{7}$/) cest?: string | null;
  @ValidateIf(sentOnProduct) @Matches(/^\d{4}$/) cfop?: string | null;
  @ValidateIf(sentOnProduct) @Matches(/^6\d{3}$/) cfop_interstate?:
    string | null;
  @ValidateIf(sentOnProduct)
  @IsString()
  @MinLength(1)
  @MaxLength(6)
  unit?: string;
  @ValidateIf(sentOnProduct)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(99999999999)
  unit_price?: number | null;
  @ValidateIf(sentOnProduct) @IsIn(['102', '101', '400', '500']) csosn?:
    string | null;
  @ValidateIf(sentOnProduct) @IsInt() @Min(0) @Max(8) origin?: number | null;
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @IsInt()
  @Min(1)
  amount_cents?: number | null;
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @Matches(/^\d{7}$/)
  municipality_code?: string | null;
}

export class ServiceFavoriteDeleteInput {
  @IsUUID() company_id!: string;
  @IsUUID() favorite_id!: string;
}

export class ServiceFavoriteUpdateInput {
  @IsUUID() company_id!: string;
  @IsUUID() favorite_id!: string;
}

export class ServiceFavoriteCreateBatchInput {
  @IsUUID() company_id!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PRODUCT_BATCH_MAX_ITEMS)
  items!: unknown[];
}

/** Tool argument name (snake_case) of each field that differs from the API. */
const API_FIELDS: Record<string, string> = {
  service_code: 'serviceCode',
  amount_cents: 'amountCents',
  municipality_code: 'municipalityCode',
  cfop_interstate: 'cfopInterstate',
  unit_price: 'unitPrice',
};
const TOOL_FIELDS = new Map(
  Object.entries(API_FIELDS).map(([tool, api]) => [api, tool]),
);

/** Renames the arguments to the API names, so both use the same validation rules. */
function toApiFields(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [API_FIELDS[key] ?? key, item]),
  );
}

const toolError = (error: ProductRowError) => ({
  ...error,
  ...(error.field
    ? { field: TOOL_FIELDS.get(error.field) ?? error.field }
    : {}),
});

const COMPANY_ID = {
  type: 'string',
  description: 'UUID of the company (see company_list)',
} as const;

export const SERVICE_FAVORITE_LIST_TOOL = {
  name: 'service_favorite_list',
  description:
    'List the favorites saved for a company. The default kind is "service": label, description, service code, optional default amount and municipality, to fill nfse_issue quickly. With kind "product": description, code, barcode, NCM, CEST, default CFOP, unit and unit price, to fill the items of nfse_issue with type "nfe" or "nfce".',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      kind: {
        type: 'string',
        enum: ['service', 'product'],
        description: 'Default service',
      },
      code: {
        type: 'string',
        maxLength: 60,
        description: 'Products only: exact code, any case',
      },
    },
    required: ['company_id'],
  },
} as const;

export const SERVICE_FAVORITE_CREATE_TOOL = {
  name: 'service_favorite_create',
  description:
    'Save a favorite for a company so it can be reused on later invoices. A service (default kind, up to 50 per company) needs label, description and service_code. With kind "product" (up to 5000; the same description updates the saved one, and a field not sent keeps the saved value) send description and, optionally, ncm, unit_price (both needed to issue a note with it), code (unique in the company), gtin, cest, cfop, cfop_interstate, unit, csosn and origin. Corvo only estimates the taxes: the person informs NCM and, when needed, CFOP and CSOSN.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      kind: {
        type: 'string',
        enum: ['service', 'product'],
        description: 'Default service',
      },
      label: {
        type: 'string',
        maxLength: 80,
        description: 'Short name (service only)',
      },
      description: {
        type: 'string',
        maxLength: 2000,
        description:
          'Service description printed on the invoice (up to 2000 characters; product: up to 120)',
      },
      service_code: {
        type: 'string',
        description: 'National service code (cTribNac), 6 digits',
      },
      amount_cents: {
        type: ['integer', 'null'],
        description: 'Default amount in cents (R$ 150,00 = 15000), optional',
      },
      municipality_code: {
        type: ['string', 'null'],
        description: 'IBGE place of service (7 digits), optional',
      },
      code: {
        type: 'string',
        maxLength: 60,
        description: 'Product: your code',
      },
      gtin: { type: ['string', 'null'], description: 'Product: barcode' },
      ncm: { type: ['string', 'null'], description: 'Product: NCM, 8 digits' },
      cest: {
        type: ['string', 'null'],
        description: 'Product: CEST, 7 digits',
      },
      cfop: { type: ['string', 'null'], description: 'Product: default CFOP' },
      cfop_interstate: {
        type: ['string', 'null'],
        description:
          'Product: CFOP for a buyer in another state (starts with 6). Ask the person; never derive it',
      },
      unit: {
        type: 'string',
        maxLength: 6,
        description: 'Product: unit, default UN',
      },
      unit_price: {
        type: ['number', 'null'],
        description: 'Product: price of one unit in reais',
      },
      csosn: {
        type: ['string', 'null'],
        description: 'Product: 102, 101, 400 or 500',
      },
      origin: {
        type: ['integer', 'null'],
        description: 'Product: origin, 0 to 8',
      },
    },
    required: ['company_id', 'description'],
  },
} as const;

const PRODUCT_PROPERTIES = {
  description: {
    type: 'string',
    maxLength: 120,
    description: 'Product name',
  },
  code: { type: ['string', 'null'], maxLength: 60, description: 'Your code' },
  gtin: { type: ['string', 'null'], description: 'Barcode' },
  ncm: { type: ['string', 'null'], description: 'NCM, 8 digits' },
  cest: { type: ['string', 'null'], description: 'CEST, 7 digits' },
  cfop: {
    type: ['string', 'null'],
    description: 'CFOP for a buyer in the company state',
  },
  cfop_interstate: {
    type: ['string', 'null'],
    description: 'CFOP for a buyer in another state (starts with 6)',
  },
  unit: { type: ['string', 'null'], maxLength: 6, description: 'Unit' },
  unit_price: {
    type: ['number', 'null'],
    description: 'Price of one unit in reais',
  },
  csosn: { type: ['string', 'null'], description: '102, 101, 400 or 500' },
  origin: { type: ['integer', 'null'], description: 'Origin, 0 to 8' },
} as const;

export const SERVICE_FAVORITE_UPDATE_TOOL = {
  name: 'service_favorite_update',
  description:
    'Change a saved favorite of a company. Send only what changes; null clears an optional field. NCM, CFOP and CSOSN are informed by the person, never derived.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      favorite_id: { type: 'string', description: 'UUID of the favorite' },
      ...PRODUCT_PROPERTIES,
      description: {
        type: 'string',
        maxLength: 2000,
        description: 'Service description, or product name (up to 120)',
      },
      label: { type: 'string', maxLength: 80, description: 'Service only' },
      service_code: {
        type: 'string',
        description: 'Service only: cTribNac, 6 digits',
      },
      amount_cents: {
        type: ['integer', 'null'],
        description: 'Service only: default amount in cents',
      },
      municipality_code: {
        type: ['string', 'null'],
        description: 'Service only: IBGE place of service',
      },
    },
    required: ['company_id', 'favorite_id'],
  },
} as const;

export const SERVICE_FAVORITE_CREATE_BATCH_TOOL = {
  name: 'service_favorite_create_batch',
  description:
    'Save up to 200 products of a company at once. A saved product is found by code, otherwise by description, and a field left out keeps its value. Each item is answered as created, updated or error (with the field and the reason); a bad item does not stop the others. NCM, CFOP and CSOSN are informed by the person, never derived.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      items: {
        type: 'array',
        minItems: 1,
        maxItems: PRODUCT_BATCH_MAX_ITEMS,
        items: {
          type: 'object',
          properties: PRODUCT_PROPERTIES,
          required: ['description'],
        },
      },
    },
    required: ['company_id', 'items'],
  },
} as const;

export const SERVICE_FAVORITE_DELETE_TOOL = {
  name: 'service_favorite_delete',
  description:
    'Remove a favorite (service or product) of a company. It does not touch invoices already issued.',
  inputSchema: {
    type: 'object',
    properties: {
      company_id: COMPANY_ID,
      favorite_id: { type: 'string', description: 'UUID of the favorite' },
    },
    required: ['company_id', 'favorite_id'],
  },
} as const;

function view(favorite: ServiceFavorite) {
  return {
    id: favorite.id,
    company_id: favorite.companyId,
    kind: favorite.kind,
    label: favorite.label,
    description: favorite.description,
    service_code: favorite.serviceCode,
    amount_cents: favorite.amountCents,
    municipality_code: favorite.municipalityCode,
    ...(favorite.kind === 'product'
      ? {
          code: favorite.code,
          gtin: favorite.gtin,
          ncm: favorite.ncm,
          cest: favorite.cest,
          cfop: favorite.cfop,
          cfop_interstate: favorite.cfopInterstate,
          unit: favorite.unit,
          unit_price: favorite.unitPrice,
          csosn: favorite.csosn,
          origin: favorite.origin,
        }
      : {}),
  };
}

/** The company must belong to the caller's workspace and environment. */
async function scope(
  companies: Companies,
  companyId: string,
  ctx: AuthContext,
): Promise<string> {
  await companies.findById(
    companyId,
    ctx.activeTenantId,
    executionEnvironment(ctx),
  );
  return ctx.activeTenantId;
}

export function createServiceFavoriteListHandler(
  favorites: Pick<ServiceFavoritesService, 'list'>,
  companies: Companies,
) {
  return async function serviceFavoriteListHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceFavoriteListInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, params.company_id, ctx);
    const list = await favorites.list(
      params.company_id,
      tenantId,
      params.kind ?? 'service',
      params.code?.trim(),
    );
    return { favorites: list.map(view) };
  };
}

export function createServiceFavoriteCreateHandler(
  favorites: Pick<ServiceFavoritesService, 'create'>,
  companies: Companies,
) {
  return async function serviceFavoriteCreateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceFavoriteCreateInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    if (typeof params.label === 'string') params.label = params.label.trim();
    if (typeof params.description === 'string')
      params.description = params.description.trim();
    if (params.kind === 'product' && params.description.length > 120)
      throw new McpToolError(
        'Invalid input: description: up to 120 characters',
      );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, params.company_id, ctx);
    const created = await favorites.create(
      params.company_id,
      tenantId,
      params.kind === 'product'
        ? {
            kind: 'product',
            label: params.description,
            description: params.description,
            // A field not sent stays undefined: the service keeps the saved value.
            // code and unit are not nullable in the schema, so null keeps it too.
            code: params.code?.trim(),
            gtin: params.gtin,
            ncm: params.ncm,
            cest: params.cest,
            cfop: params.cfop,
            cfopInterstate: params.cfop_interstate,
            unit: params.unit ?? undefined,
            unitPrice: params.unit_price,
            csosn: params.csosn,
            origin: params.origin,
          }
        : {
            kind: 'service',
            label: params.label as string,
            description: params.description,
            serviceCode: params.service_code,
            amountCents: params.amount_cents ?? null,
            municipalityCode: params.municipality_code ?? null,
          },
    );
    return view(created);
  };
}

export function createServiceFavoriteDeleteHandler(
  favorites: Pick<ServiceFavoritesService, 'delete'>,
  companies: Companies,
) {
  return async function serviceFavoriteDeleteHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceFavoriteDeleteInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, params.company_id, ctx);
    await favorites.delete(params.favorite_id, params.company_id, tenantId);
    return { favorite_id: params.favorite_id, deleted: true };
  };
}

export function createServiceFavoriteUpdateHandler(
  favorites: Pick<ServiceFavoritesService, 'update'>,
  companies: Companies,
) {
  return async function serviceFavoriteUpdateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const { company_id, favorite_id, ...rest } = (rawParams ?? {}) as Record<
      string,
      unknown
    >;
    const ids = plainToInstance(ServiceFavoriteUpdateInput, {
      company_id,
      favorite_id,
    });
    const changes = plainToInstance(
      UpdateServiceFavoriteDto,
      toApiFields(rest) as Record<string, unknown>,
    );
    const errors = [
      ...(await validate(ids)),
      ...(await validate(changes, {
        whitelist: true,
        forbidNonWhitelisted: true,
      })),
    ];
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, ids.company_id, ctx);
    const updated = await favorites.update(
      ids.favorite_id,
      ids.company_id,
      tenantId,
      { ...changes },
    );
    return view(updated);
  };
}

export function createServiceFavoriteCreateBatchHandler(
  favorites: Pick<ServiceFavoritesService, 'saveProducts'>,
  companies: Companies,
) {
  return async function serviceFavoriteCreateBatchHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const params = plainToInstance(
      ServiceFavoriteCreateBatchInput,
      (rawParams ?? {}) as Record<string, unknown>,
    );
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    const tenantId = await scope(companies, params.company_id, ctx);
    // plainToInstance may rebuild the items, so they are read from the arguments as sent.
    const items = (rawParams as { items: unknown[] }).items;
    const rows = await Promise.all(
      items.map((item) => toProductRow(toApiFields(item))),
    );
    const result = await favorites.saveProducts(
      params.company_id,
      tenantId,
      rows,
    );
    return {
      ...result,
      results: result.results.map((row) =>
        row.errors ? { ...row, errors: row.errors.map(toolError) } : row,
      ),
    };
  };
}
