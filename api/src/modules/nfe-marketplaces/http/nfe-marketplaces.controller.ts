import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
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
import type { RequestWithAuthContext } from '@/modules/auth/auth-context';
import { CompanyService } from '@/modules/company/application/company.service';
import { data } from '@/shared/http/response';
import type { DataEnvelope } from '@/shared/http/response';
import { NfeMarketplacesService } from '../application/nfe-marketplaces.service';
import type { NfeMarketplace } from '../domain/nfe-marketplace';
import { SaveNfeMarketplaceDto } from './nfe-marketplaces.dto';

@UseGuards(ExecutionEnvironmentGuard)
@ApiTags('nfe-marketplaces')
@Controller('companies/:companyId/nfe-marketplaces')
export class NfeMarketplacesController {
  constructor(
    private readonly marketplaces: NfeMarketplacesService,
    private readonly companies: CompanyService,
  ) {}

  /** The company must belong to the active tenant and environment. */
  private async scope(companyId: string, req: RequestWithAuthContext) {
    const context = req.authContext;
    if (!context)
      throw new UnauthorizedException({
        code: 'TENANT_CONTEXT_REQUIRED',
        message: 'Authentication context is required',
      });
    await this.companies.findById(
      companyId,
      context.activeTenantId,
      executionEnvironment(context),
    );
    return context.activeTenantId;
  }

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission('nfe.documents.view')
  @ApiOperation({
    summary: 'List the marketplaces of a company (NF-e intermediary)',
  })
  async list(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<NfeMarketplace[]>> {
    const tenantId = await this.scope(companyId, req);
    return data(await this.marketplaces.list(companyId, tenantId));
  }

  @Post()
  @ApiKeyEndpoint()
  @RequirePermission('nfe.documents.issue')
  @ApiOperation({
    summary: 'Save a marketplace for the company; the same CNPJ updates it',
  })
  async save(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() dto: SaveNfeMarketplaceDto,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<NfeMarketplace>> {
    const tenantId = await this.scope(companyId, req);
    return data(await this.marketplaces.save(companyId, tenantId, dto));
  }

  @Delete(':marketplaceId')
  @ApiKeyEndpoint()
  @RequirePermission('nfe.documents.issue')
  @ApiOperation({ summary: 'Remove a marketplace of the company' })
  async remove(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Param('marketplaceId', new ParseUUIDPipe()) marketplaceId: string,
    @Req() req: RequestWithAuthContext,
  ): Promise<DataEnvelope<{ deleted: true }>> {
    const tenantId = await this.scope(companyId, req);
    await this.marketplaces.delete(marketplaceId, companyId, tenantId);
    return data({ deleted: true });
  }
}
