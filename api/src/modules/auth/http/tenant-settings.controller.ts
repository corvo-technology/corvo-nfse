import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { data } from '@/shared/http/response';
import { WorkspaceSettingsService } from '@/modules/certificate/application/workspace-settings.service';
import { ApiKeyEndpoint } from '../api-key-endpoint.decorator';
import type { RequestWithAuthContext } from '../auth-context';
import { RequirePermission } from '../require-permission.decorator';
import { UpdateTenantSettingsDto } from './tenant-settings.dto';

/**
 * The workspace settings of the office mode. Registered by CertificateModule (it needs the
 * certificate repository, and AuthModule cannot import that module without a cycle).
 */
@ApiTags('settings')
@Controller('settings')
export class TenantSettingsController {
  constructor(private readonly settings: WorkspaceSettingsService) {}

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission('nfse.companies.view')
  @ApiOperation({ summary: 'Get the workspace settings of the office mode' })
  async get(@Req() req: RequestWithAuthContext) {
    return data(await this.settings.get(req.authContext!.activeTenantId));
  }

  @Patch()
  @ApiKeyEndpoint()
  @RequirePermission('settings.manage')
  @ApiOperation({
    summary: 'Update the workspace settings of the office mode',
  })
  async update(
    @Body() dto: UpdateTenantSettingsDto,
    @Req() req: RequestWithAuthContext,
  ) {
    return data(
      await this.settings.update(req.authContext!.activeTenantId, dto),
    );
  }
}
