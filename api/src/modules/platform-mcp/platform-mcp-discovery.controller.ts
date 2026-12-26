import { Controller, Get, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { McpUrlService } from '@/modules/mcp/mcp-urls.service';
import { RawResponse } from '@/shared/http/response.interceptor';
import { platformMcpResource } from './platform-mcp-auth.guard';
import { PLATFORM_MCP_SCOPES } from './platform-mcp.constants';

/**
 * RFC 9728 and RFC 8414 documents of the admin MCP, at the path-suffixed
 * well-known addresses (excluded from the global prefix in `bootstrap-http.ts`).
 */
@PublicRoute()
@ApiExcludeController()
@Controller()
@RawResponse()
export class PlatformMcpDiscoveryController {
  constructor(private readonly urls: McpUrlService) {}

  @Get('/.well-known/oauth-protected-resource/v1/platform-mcp')
  protectedResource(@Req() req: Request): Record<string, unknown> {
    const resource = platformMcpResource(this.urls, req);
    return {
      resource,
      authorization_servers: [resource],
      scopes_supported: [...PLATFORM_MCP_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'Corvo platform',
    };
  }

  @Get('/.well-known/oauth-authorization-server/v1/platform-mcp')
  authorizationServer(@Req() req: Request): Record<string, unknown> {
    const issuer = platformMcpResource(this.urls, req);
    return {
      issuer,
      authorization_endpoint: `${issuer}/authorize`,
      token_endpoint: `${issuer}/token`,
      revocation_endpoint: `${issuer}/revoke`,
      registration_endpoint: `${issuer}/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...PLATFORM_MCP_SCOPES],
    };
  }
}
