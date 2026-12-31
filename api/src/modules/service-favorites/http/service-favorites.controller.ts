import {
  Body,
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ExecutionEnvironmentGuard,
  executionEnvironment,
} from '@/modules/auth/execution-environment.guard';
import { RequirePermission } from '@/modules/auth/require-permission.decorator';
import { ApiKeyEndpoint } from '@/modules/auth/api-key-endpoint.decorator';
import type {
  AuthContext,
  RequestWithAuthContext,
} from '@/modules/auth/auth-context';
import { CompanyService } from '@/modules/company/application/company.service';
import { data } from '@/shared/http/response';
import type { CursorPage } from '@/shared/http/pagination';
import type { DataEnvelope } from '@/shared/http/response';
import { ServiceFavoritesService } from '../application/service-favorites.service';
import type { ProductBatchResult } from '../application/service-favorites.service';
import type {
  NewServiceFavorite,
  ServiceFavorite,
} from '../domain/service-favorite';
import {
  CreateProductsBatchDto,
  CreateServiceFavoriteDto,
  ListServiceFavoritesQuery,
  PRODUCT_DESCRIPTION_MAX,
  UpdateServiceFavoriteDto,
} from './service-favorites.dto';
import { toProductRow } from './product-row';

function toNewFavorite(dto: CreateServiceFavoriteDto): NewServiceFavorite {
  if (dto.kind !== 'product')
    return {
      kind: 'service',
      label: dto.label as string,
      description: dto.description,
      serviceCode: dto.serviceCode,
      amountCents: dto.amountCents ?? null,
      municipalityCode: dto.municipalityCode ?? null,
    };
  if (dto.description.length > PRODUCT_DESCRIPTION_MAX)
    throw new BadRequestException({
      code: 'ERROR_VALIDATION',
      message: `description of a product has up to ${PRODUCT_DESCRIPTION_MAX} characters`,
    });
  // A field left out stays undefined: the service decides what it becomes.
  return {
    kind: 'product',
    label: dto.description,
    description: dto.description,
    code: dto.code,
    gtin: dto.gtin,
    ncm: dto.ncm,
    cest: dto.cest,
    cfop: dto.cfop,
    cfopInterstate: dto.cfopInterstate,
    unit: dto.unit,
    unitPrice: dto.unitPrice,
    csosn: dto.csosn,
    origin: dto.origin,
  };
}

@UseGuards(ExecutionEnvironmentGuard)
@ApiTags('service-favorites')
@Controller('companies/:companyId/service-favorites')
export class ServiceFavoritesController {
  constructor(
    private readonly favorites: ServiceFavoritesService,
    private readonly companies: CompanyService,
  ) {}

  private requireAuthContext(req: RequestWithAuthContext): AuthContext {
    const context = req.authContext;
    if (!context)
      throw new UnauthorizedException({
        code: 'TENANT_CONTEXT_REQUIRED',
        message: 'Authentication context is required',
      });
    return context;
  }

  /** The company must belong to the active tenant and environment. */
  private async scope(companyId: string, req: RequestWithAuthContext) {
    const context = this.requireAuthContext(req);
    await this.companies.findById(
      companyId,
      context.activeTenantId,
      executionEnvironment(context),
    );
    return context.activeTenantId;
  }

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission(['nfse.invoices.view', 'nfe.documents.view'])
  @ApiOperation({
    summary:
      'List the favorite services of a company (`?kind=product` lists the products)',
  })
  async list(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Req() req: RequestWithAuthContext,
    @Query() query: ListServiceFavoritesQuery,
  ): Promise<DataEnvelope<ServiceFavorite[]> | CursorPage<ServiceFavorite>> {
    const tenantId = await this.scope(companyId, req);
    const kind = query.kind ?? 'service';
    if (query.code !== undefined && kind !== 'product')
      throw new BadRequestException({
        code: 'ERROR_VALIDATION',
        message: 'code only applies to kind=product',
      });
    // Without limit or cursor the whole list comes, as it always did.
    if (query.limit === undefined && query.cursor === undefined)
      return data(
        await this.favorites.list(companyId, tenantId, kind, query.code),
      );
    return this.favorites.listPage(companyId, tenantId, kind, query);
  }

  @Post()
  @ApiKeyEndpoint()
  @RequirePermission(['nfse.invoices.issue', 'nfe.documents.issue'])
  @ApiOperation({
    summary:
      'Save a favorite service for the company, or a product with `kind: "product"`',
  })
  async create(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() dto: CreateServiceFavoriteDto,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<ServiceFavorite>> {
    const tenantId = await this.scope(companyId, req);
    return data(
      await this.favorites.create(companyId, tenantId, toNewFavorite(dto)),
    );
  }

  @Post('products/batch')
  @HttpCode(200)
  @ApiKeyEndpoint()
  @RequirePermission(['nfse.invoices.issue', 'nfe.documents.issue'])
  @ApiOperation({ summary: 'Save up to 200 products of the company at once' })
  async createProductsBatch(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() dto: CreateProductsBatchDto,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<ProductBatchResult>> {
    const tenantId = await this.scope(companyId, req);
    const rows = await Promise.all(dto.items.map(toProductRow));
    return data(await this.favorites.saveProducts(companyId, tenantId, rows));
  }

  @Patch(':favoriteId')
  @ApiKeyEndpoint()
  @RequirePermission(['nfse.invoices.issue', 'nfe.documents.issue'])
  @ApiOperation({ summary: 'Change a favorite (product or service)' })
  async update(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('favoriteId', new ParseUUIDPipe()) favoriteId: string,
    @Body() dto: UpdateServiceFavoriteDto,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<ServiceFavorite>> {
    const tenantId = await this.scope(companyId, req);
    return data(
      await this.favorites.update(favoriteId, companyId, tenantId, {
        ...dto,
      }),
    );
  }

  @Delete(':favoriteId')
  @ApiKeyEndpoint()
  @RequirePermission(['nfse.invoices.issue', 'nfe.documents.issue'])
  @ApiOperation({ summary: 'Remove a favorite (service or product)' })
  async remove(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('favoriteId', new ParseUUIDPipe()) favoriteId: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<{ deleted: true }>> {
    const tenantId = await this.scope(companyId, req);
    await this.favorites.delete(favoriteId, companyId, tenantId);
    return data({ deleted: true });
  }
}
