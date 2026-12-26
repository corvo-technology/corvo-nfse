/* eslint-disable @typescript-eslint/await-thenable */
import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthContextService } from './application/auth-context.service';
import { ApiKeyService } from './application/api-key.service';
import { PUBLIC_ROUTE_KEY } from './application/public-route.decorator';
import {
  API_KEY_ENDPOINT,
  API_KEY_WORKSPACE_ROUTE,
  WORKSPACE_HEADER,
} from './api-key-endpoint.decorator';
import { SharedPlanDirectory } from './infra/shared-plan.directory';
import type { Response } from 'express';
import { PLATFORM_ADMIN_ONLY } from './platform-admin-only.decorator';

const UUID =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

const headerNotAllowed = () =>
  new BadRequestException({
    code: 'WORKSPACE_HEADER_NOT_ALLOWED',
    message: `The ${WORKSPACE_HEADER} header is not accepted here`,
  });

const keyNotAllowed = () =>
  new ForbiddenException({
    code: 'WORKSPACE_KEY_NOT_ALLOWED',
    message: 'Only a full_access API key can reach other workspaces',
  });

type HttpRequest = {
  headers?: Record<string, string | string[] | undefined>;
  path?: string;
  method?: string;
  authContext?: unknown;
  authMode?: 'api_key' | 'bearer' | 'cookie';
  validatedApiKeyId?: string;
};

/**
 * Guard that authenticates requests via the `x-api-key` header.
 *
 * When the header is present the guard validates the key, builds a full
 * {@link AuthContext} for the owning tenant and attaches it to the request.
 * This allows downstream guards (TenantContextGuard, PermissionGuard, etc.)
 * to work unchanged.
 *
 * When the header is absent the guard delegates to the next guard in the
 * chain (i.e. JwtAuthGuard via the global APP_GUARD registration).
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly apiKeyService: ApiKeyService,
    private readonly authContextService: AuthContextService,
    private readonly workspaces: SharedPlanDirectory,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    const workspaceHeader = request.headers?.[WORKSPACE_HEADER.toLowerCase()];
    if (this.isPublic(context)) {
      // Assistant tokens are checked on public routes: the header is refused there too.
      if (workspaceHeader !== undefined && request.headers?.authorization)
        throw headerNotAllowed();
      return true;
    }
    const rawKey = this.extractApiKey(request);
    if (!rawKey) {
      // The header belongs to API keys: a session or an assistant token never picks a workspace.
      if (
        workspaceHeader !== undefined &&
        (request.headers?.authorization || request.headers?.cookie)
      )
        throw headerNotAllowed();
      // No API key provided - fall through to the next guard (JwtAuthGuard).
      return true;
    }

    const apiKey = await this.apiKeyService.validate(rawKey);

    if (!this.isApiKeyEndpoint(context)) {
      // The platform admin does not exist for API keys: 404, never 403.
      if (this.isPlatformAdminOnly(context)) {
        throw new NotFoundException({
          code: 'RESOURCE_NOT_FOUND',
          message: 'Resource not found',
        });
      }
      throw new ForbiddenException({
        code: 'API_KEY_NOT_ALLOWED',
        message:
          'This endpoint is not available through API-key authentication',
      });
    }

    // The one place that decides which workspace a key request is about: everything after it,
    // row-level security included, sees only that one.
    const tenantId = await this.resolveWorkspace(
      context,
      apiKey,
      workspaceHeader,
    );

    // The persisted key environment is authoritative for fiscal resources.
    const authContext = await this.authContextService.buildForApiKey(
      tenantId,
      apiKey.scope,
      apiKey.environment,
    );
    authContext.apiKeyTenantId = apiKey.tenantId;
    const response = context.switchToHttp().getResponse<Response>();
    response.setHeader(WORKSPACE_HEADER, tenantId);
    response.vary(WORKSPACE_HEADER);

    request.validatedApiKeyId = apiKey.id;
    request.authContext = authContext;
    request.authMode = 'api_key';

    // Fire-and-forget last-used update so we don't add latency to the request.
    this.apiKeyService
      .touchLastUsed(apiKey.id, apiKey.tenantId)
      .catch(() => {});

    return true;
  }

  /**
   * The workspace of the key, or the one named in the header when it uses the key's plan. Anything
   * else is the same 404: whether a workspace exists is not this caller's business.
   */
  private async resolveWorkspace(
    context: ExecutionContext,
    apiKey: { tenantId: string; scope: string },
    header: string | string[] | undefined,
  ): Promise<string> {
    const fullAccess = apiKey.scope === 'full_access';
    const workspaceRoute = this.reflector.getAllAndOverride<boolean>(
      API_KEY_WORKSPACE_ROUTE,
      [context.getHandler(), context.getClass()],
    );
    if (workspaceRoute) {
      if (!fullAccess) throw keyNotAllowed();
      if (header !== undefined) throw headerNotAllowed();
    }
    if (header === undefined) return apiKey.tenantId;
    // A repeated header arrives as one comma-separated value, which is not an id.
    const named = typeof header === 'string' ? header.trim().toLowerCase() : '';
    if (named === apiKey.tenantId.toLowerCase()) return apiKey.tenantId;
    if (!fullAccess) throw keyNotAllowed();
    if (
      !UUID.test(named) ||
      !(await this.workspaces.isSharedWith(named, apiKey.tenantId))
    )
      throw new NotFoundException({
        code: 'WORKSPACE_NOT_FOUND',
        message: 'Workspace not found',
      });
    return named;
  }

  private isPublic(context: ExecutionContext): boolean {
    return Boolean(
      this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
  }

  private isApiKeyEndpoint(context: ExecutionContext): boolean {
    return Boolean(
      this.reflector.getAllAndOverride<boolean>(API_KEY_ENDPOINT, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
  }

  private isPlatformAdminOnly(context: ExecutionContext): boolean {
    return Boolean(
      this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN_ONLY, [
        context.getHandler(),
        context.getClass(),
      ]),
    );
  }

  private extractApiKey(request: HttpRequest): string | undefined {
    const value =
      request.headers?.['x-api-key'] ?? request.headers?.['X-API-Key'];
    const raw = Array.isArray(value) ? value[0] : value;
    return raw?.trim() || undefined;
  }
}
