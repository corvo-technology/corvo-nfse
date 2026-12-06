import { Body, Controller, Get, Patch, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { data } from '@/shared/http/response';
import { ICertificateRepository } from '@/modules/certificate/domain/certificate.repository';
import { ProxyModeInUseError } from '@/modules/certificate/domain/proxy-errors';
import { parseDpsSeries } from '@/modules/company/domain/dps-series';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { recordSafely } from '@/shared/audit/record-safely';
import { ApiKeyEndpoint } from '../api-key-endpoint.decorator';
import type { RequestWithAuthContext } from '../auth-context';
import { RequirePermission } from '../require-permission.decorator';
import { ProxyModePolicy } from '../application/proxy-mode.policy';
import { TenantSettingsService } from '../application/tenant-settings.service';
import {
  effectiveDefaultDpsSeries,
  type TenantSettings,
} from '../domain/tenant-settings';
import {
  TenantSettingsResponseDto,
  UpdateTenantSettingsDto,
} from './tenant-settings.dto';

/**
 * The workspace settings of the office mode. Registered by CertificateModule (it needs the
 * certificate repository, and AuthModule cannot import that module without a cycle).
 */
@ApiTags('settings')
@Controller('settings')
export class TenantSettingsController {
  constructor(
    private readonly settings: TenantSettingsService,
    private readonly policy: ProxyModePolicy,
    private readonly certificates: ICertificateRepository,
    private readonly audit: AccountAuditRecorder,
  ) {}

  private view(settings: TenantSettings): TenantSettingsResponseDto {
    return {
      proxyMode: settings.proxyMode,
      defaultDpsSeries: settings.defaultDpsSeries,
      effectiveDefaultDpsSeries: effectiveDefaultDpsSeries(settings),
      proxyModeAvailable: this.policy.featureEnabled(),
    };
  }

  @Get()
  @ApiKeyEndpoint()
  @RequirePermission('nfse.companies.view')
  @ApiOperation({ summary: 'Get the workspace settings of the office mode' })
  async get(@Req() req: RequestWithAuthContext) {
    return data(
      this.view(
        await this.settings.getSettings(req.authContext!.activeTenantId),
      ),
    );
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
    const tenantId = req.authContext!.activeTenantId;
    const current = await this.settings.getSettings(tenantId);
    const patch: Partial<TenantSettings> = {};

    if (dto.defaultDpsSeries !== undefined)
      patch.defaultDpsSeries =
        dto.defaultDpsSeries === null
          ? null
          : parseDpsSeries(dto.defaultDpsSeries);

    const turning =
      dto.proxyMode !== undefined && dto.proxyMode !== current.proxyMode;
    if (turning) {
      if (dto.proxyMode) {
        this.policy.assertCanEnter();
      } else {
        const using =
          await this.certificates.countCompaniesOnProxyCertificates(tenantId);
        if (using > 0) throw new ProxyModeInUseError(using);
      }
      patch.proxyMode = dto.proxyMode;
    }

    const next =
      Object.keys(patch).length > 0
        ? await this.settings.updateSettings(tenantId, patch)
        : current;

    if (turning)
      await recordSafely(this.audit, {
        tenantId,
        action: 'settings.proxy_mode_changed',
        metadata: { from: current.proxyMode, to: next.proxyMode },
      });
    return data(this.view(next));
  }
}
