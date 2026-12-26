import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { McpUrlService } from '@/modules/mcp/mcp-urls.service';
import { PlatformMcpAuthService } from './platform-mcp-auth.service';
import type { PlatformMcpConnection } from './platform-mcp.store';

export type RequestWithPlatformMcp = Request & {
  platformMcpConnection?: PlatformMcpConnection;
};

/** Where the admin MCP and its OAuth documents live. */
export const platformMcpResource = (urls: McpUrlService, req: Request) =>
  `${urls.apiOrigin(req)}/${urls.apiPrefix()}/platform-mcp`;

/** Bearer token of the admin MCP only: any other token is refused. */
@Injectable()
export class PlatformMcpAuthGuard implements CanActivate {
  constructor(
    private readonly auth: PlatformMcpAuthService,
    private readonly urls: McpUrlService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithPlatformMcp>();
    const token = (req.headers.authorization ?? '')
      .replace(/^Bearer\s+/i, '')
      .trim();
    try {
      if (!token)
        throw new UnauthorizedException({
          code: 'MCP_AUTH_INVALID',
          message: 'Missing authorization header',
        });
      req.platformMcpConnection = await this.auth.validateAccessToken(token);
    } catch (error) {
      context
        .switchToHttp()
        .getResponse<Response>()
        .setHeader(
          'WWW-Authenticate',
          `Bearer resource_metadata="${this.urls.apiOrigin(req)}/.well-known/oauth-protected-resource/${this.urls.apiPrefix()}/platform-mcp"`,
        );
      throw error;
    }
    return true;
  }
}
