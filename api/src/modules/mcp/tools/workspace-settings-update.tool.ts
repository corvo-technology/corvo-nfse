import { plainToInstance } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import type {
  WorkspaceSettingsService,
  WorkspaceSettingsView,
} from '@/modules/certificate/application/workspace-settings.service';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  previewResult,
} from './confirmation';
import { seriesAsText } from './company-update.tool';
import { explainProxyError } from './proxy-tool-errors';
import { invalidInput } from './tool-input-errors';
import { McpToolError } from './tool-error';

export const WORKSPACE_SETTINGS_UPDATE_TOOL = {
  name: 'workspace_settings_update',
  description:
    'Turn the office mode (modo escritório) of the workspace on or off and/or set the default DPS series of new companies (send at least one of proxy_mode and default_dps_series). Office mode is for accounting offices that issue NFS-e for many client companies with ONE procurator certificate (see certificate_upload without tax_id). Only workspace administrators can do it. While the operator has not released the feature on this installation it answers PROXY_MODE_UNAVAILABLE and nothing can be turned on. Turning it off is refused while companies still issue with an office certificate. Companies already registered keep their DPS series.' +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      proxy_mode: {
        type: 'boolean',
        description: 'true turns the office mode on, false turns it off.',
      },
      default_dps_series: {
        type: ['string', 'number', 'null'],
        description:
          'DPS series new companies start with, a number from 1 to 99999. null goes back to the default (2 in office mode, 1 otherwise).',
      },
      ...CONFIRMATION_PROPERTIES,
    },
  },
} as const;

class WorkspaceSettingsUpdateInput {
  @IsOptional() @IsBoolean() proxy_mode?: boolean;
  /** null clears it. */
  @IsOptional() @IsString() default_dps_series?: string | null;
  @IsOptional() @IsBoolean() confirm?: boolean;
}

function toWire(view: WorkspaceSettingsView) {
  return {
    proxy_mode: view.proxyMode,
    default_dps_series: view.defaultDpsSeries,
    effective_default_dps_series: view.effectiveDefaultDpsSeries,
    proxy_mode_available: view.proxyModeAvailable,
  };
}

export function createWorkspaceSettingsUpdateHandler(
  settings: Pick<WorkspaceSettingsService, 'get' | 'check' | 'update'>,
) {
  return async function workspaceSettingsUpdateHandler(
    rawParams: unknown,
    ctx: AuthContext,
  ) {
    const raw = (rawParams ?? {}) as Record<string, unknown>;
    const params = plainToInstance(WorkspaceSettingsUpdateInput, {
      ...raw,
      default_dps_series: seriesAsText(raw.default_dps_series),
    });
    // null is a real value here (it clears the series); class-validator skips it with IsOptional.
    if (raw.default_dps_series === null) params.default_dps_series = null;
    const errors = await validate(params);
    if (errors.length > 0) throw invalidInput(errors);
    if (
      params.proxy_mode === undefined &&
      params.default_dps_series === undefined
    )
      throw new McpToolError(
        'Invalid input: send at least one of proxy_mode, default_dps_series',
      );

    const tenantId = ctx.activeTenantId;
    const change = {
      ...(params.proxy_mode !== undefined
        ? { proxyMode: params.proxy_mode }
        : {}),
      ...(params.default_dps_series !== undefined
        ? { defaultDpsSeries: params.default_dps_series }
        : {}),
    };
    try {
      if (params.confirm !== true) {
        const before = await settings.get(tenantId);
        // The refusals show up in the preview too: nothing is promised that cannot be done.
        const { patch } = await settings.check(tenantId, change);
        return previewResult({
          action: 'workspace_settings_update',
          current: toWire(before),
          changes: {
            proxy_mode:
              params.proxy_mode === undefined ||
              params.proxy_mode === before.proxyMode
                ? 'unchanged'
                : params.proxy_mode
                  ? 'turn on'
                  : 'turn off',
            default_dps_series:
              'defaultDpsSeries' in patch
                ? (patch.defaultDpsSeries ?? 'default')
                : 'unchanged',
          },
          effect:
            params.proxy_mode === undefined
              ? 'Only the default DPS series of new companies changes. Companies already registered keep theirs.'
              : params.proxy_mode
                ? 'Office mode lets the workspace upload a procurator certificate and register companies in a batch. Companies already registered keep issuing as before.'
                : 'Office mode goes off. Nothing changes for companies that issue with their own certificate.',
        });
      }
      const updated = await settings.update(tenantId, change);
      return {
        status: 'done',
        done: true,
        settings: toWire(updated),
        message:
          params.proxy_mode === undefined
            ? 'Default DPS series updated.'
            : updated.proxyMode
              ? 'Office mode is on. Upload the procurator certificate with certificate_upload (without tax_id).'
              : 'Office mode is off.',
      };
    } catch (error) {
      throw explainProxyError(error);
    }
  };
}
