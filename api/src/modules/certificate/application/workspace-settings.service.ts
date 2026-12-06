import { Injectable } from '@nestjs/common';
import { AccountAuditRecorder } from '@/modules/account-audit/domain/account-audit';
import { ProxyModePolicy } from '@/modules/auth/application/proxy-mode.policy';
import { TenantSettingsService } from '@/modules/auth/application/tenant-settings.service';
import {
  effectiveDefaultDpsSeries,
  type TenantSettings,
} from '@/modules/auth/domain/tenant-settings';
import { parseDpsSeries } from '@/modules/company/domain/dps-series';
import { recordSafely } from '@/shared/audit/record-safely';
import { ICertificateRepository } from '../domain/certificate.repository';
import { ProxyModeInUseError } from '../domain/proxy-errors';

export interface WorkspaceSettingsView {
  proxyMode: boolean;
  defaultDpsSeries: string | null;
  effectiveDefaultDpsSeries: string;
  proxyModeAvailable: boolean;
}

export interface WorkspaceSettingsChange {
  proxyMode?: boolean;
  defaultDpsSeries?: string | null;
}

/**
 * The office-mode settings of a workspace. One place for the rules, used by `/settings` and by
 * the MCP tool `workspace_settings_update`. It lives with the certificates because turning the
 * mode off must look at the companies that still use an office certificate.
 */
@Injectable()
export class WorkspaceSettingsService {
  constructor(
    private readonly settings: TenantSettingsService,
    private readonly policy: ProxyModePolicy,
    private readonly certificates: ICertificateRepository,
    private readonly audit: AccountAuditRecorder,
  ) {}

  private view(settings: TenantSettings): WorkspaceSettingsView {
    return {
      proxyMode: settings.proxyMode,
      defaultDpsSeries: settings.defaultDpsSeries,
      effectiveDefaultDpsSeries: effectiveDefaultDpsSeries(settings),
      proxyModeAvailable: this.policy.featureEnabled(),
    };
  }

  async get(tenantId: string): Promise<WorkspaceSettingsView> {
    return this.view(await this.settings.getSettings(tenantId));
  }

  /**
   * Everything `update` would refuse, checked without writing: the series is valid, the release
   * switch allows turning the mode on, and no company uses an office certificate when turning it off.
   */
  async check(
    tenantId: string,
    change: WorkspaceSettingsChange,
  ): Promise<{
    current: TenantSettings;
    patch: Partial<TenantSettings>;
    turning: boolean;
  }> {
    const current = await this.settings.getSettings(tenantId);
    const patch: Partial<TenantSettings> = {};

    if (change.defaultDpsSeries !== undefined)
      patch.defaultDpsSeries =
        change.defaultDpsSeries === null
          ? null
          : parseDpsSeries(change.defaultDpsSeries);

    const turning =
      change.proxyMode !== undefined && change.proxyMode !== current.proxyMode;
    if (turning) {
      if (change.proxyMode) {
        this.policy.assertCanEnter();
      } else {
        const using =
          await this.certificates.countCompaniesOnProxyCertificates(tenantId);
        if (using > 0) throw new ProxyModeInUseError(using);
      }
      patch.proxyMode = change.proxyMode;
    }
    return { current, patch, turning };
  }

  async update(
    tenantId: string,
    change: WorkspaceSettingsChange,
  ): Promise<WorkspaceSettingsView> {
    const { current, patch, turning } = await this.check(tenantId, change);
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
    return this.view(next);
  }
}
