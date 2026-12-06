import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ProxyModeDisabledError,
  ProxyModeUnavailableError,
} from '@/modules/certificate/domain/proxy-errors';
import { TenantSettingsService } from './tenant-settings.service';

/**
 * Gate of the office mode. The release switch (`NFSE_PROXY_MODE_ENABLED`) only stops anyone from
 * ENTERING the mode (turn it on, upload or attach a proxy certificate); it never cuts issuing for
 * a tenant that is already in it.
 */
@Injectable()
export class ProxyModePolicy {
  constructor(
    private readonly config: ConfigService,
    private readonly settings: TenantSettingsService,
  ) {}

  /** The release switch; off when the variable is missing. */
  featureEnabled(): boolean {
    return this.config.get<boolean>('NFSE_PROXY_MODE_ENABLED') === true;
  }

  /** 422 `PROXY_MODE_UNAVAILABLE` while the release switch is off. */
  assertCanEnter(): void {
    if (!this.featureEnabled()) throw new ProxyModeUnavailableError();
  }

  /** 422 `PROXY_MODE_DISABLED` unless the tenant turned the mode on. */
  async assertTenantEnabled(tenantId: string): Promise<void> {
    const settings = await this.settings.getSettings(tenantId);
    if (!settings.proxyMode) throw new ProxyModeDisabledError();
  }
}
