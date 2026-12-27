import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { nanoid } from 'nanoid';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import type { OAuthClient } from '@/modules/auth/domain/oauth-client';
import { IOAuthClientRepository } from '@/modules/auth/domain/oauth-client.repository';
import { RegisterClientDto } from '@/modules/mcp/dto/register-client.dto';
import {
  isAcceptableRedirectUri,
  matchesRegisteredRedirectUri,
} from '@/modules/mcp/mcp-client-policy';
import { McpUrlService } from '@/modules/mcp/mcp-urls.service';
import { RawResponse } from '@/shared/http/response.interceptor';
import {
  PlatformMcpAuthService,
  type PlatformMcpTokens,
} from './platform-mcp-auth.service';
import {
  PLATFORM_MCP_CLIENT_ID_PATTERN,
  PLATFORM_MCP_CLIENT_PREFIX,
  PLATFORM_MCP_SCOPES,
} from './platform-mcp.constants';
import { PlatformAuthorizeQueryDto } from './platform-mcp.dto';

const DEFAULT_CLIENT_NAME = 'Aplicativo de IA';

/** An active client of this server, with the redirect URI registered. */
export async function requirePlatformClient(
  clients: IOAuthClientRepository,
  clientId: string,
  redirectUri: string,
): Promise<OAuthClient> {
  const client = PLATFORM_MCP_CLIENT_ID_PATTERN.test(clientId)
    ? await clients.findById(clientId)
    : null;
  if (!client?.isActive)
    throw new BadRequestException({
      code: 'MCP_INVALID_CLIENT',
      message: 'Unknown or inactive client',
    });
  if (!matchesRegisteredRedirectUri(client.redirectUris, redirectUri))
    throw new BadRequestException({
      code: 'MCP_INVALID_REDIRECT_URI',
      message: 'redirect_uri is not registered for this client',
    });
  return client;
}

/** OAuth of the administrative MCP: registration, authorize, token and revoke. */
@PublicRoute()
@ApiExcludeController()
@Controller('platform-mcp')
@RawResponse()
export class PlatformMcpOAuthController {
  constructor(
    @Inject(IOAuthClientRepository)
    private readonly clients: IOAuthClientRepository,
    private readonly urls: McpUrlService,
    private readonly auth: PlatformMcpAuthService,
  ) {}

  /** RFC 7591, public PKCE clients only. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @HttpCode(201)
  async register(
    @Body() body: RegisterClientDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const redirectUris = [...new Set(body.redirect_uris)];
    const refuse = (error: string, description: string) => {
      res.status(400);
      return { error, error_description: description };
    };
    if (!redirectUris.every(isAcceptableRedirectUri))
      return refuse(
        'invalid_redirect_uri',
        'redirect_uris must be https, loopback http or a private-use scheme',
      );
    if (
      body.token_endpoint_auth_method !== undefined &&
      body.token_endpoint_auth_method !== 'none'
    )
      return refuse(
        'invalid_client_metadata',
        'Only public clients are supported',
      );
    const name =
      [...(body.client_name ?? '')]
        .filter((c) => c.charCodeAt(0) >= 32 && c !== '<' && c !== '>')
        .join('')
        .trim() || DEFAULT_CLIENT_NAME;
    const now = new Date();
    const client = await this.clients.save({
      id: `${PLATFORM_MCP_CLIENT_PREFIX}${nanoid(21)}`,
      name,
      redirectUris,
      scopes: [...PLATFORM_MCP_SCOPES],
      isFirstParty: false,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    return {
      client_id: client.id,
      client_name: client.name,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: client.scopes.join(' '),
    };
  }

  /** Validates the request and hands the browser to the dashboard consent screen. */
  @Get('authorize')
  async authorize(
    @Query() query: PlatformAuthorizeQueryDto,
    @Res({ passthrough: false }) res: Response,
  ): Promise<void> {
    await requirePlatformClient(
      this.clients,
      query.client_id,
      query.redirect_uri,
    );
    const params = new URLSearchParams({
      client_id: query.client_id,
      redirect_uri: query.redirect_uri,
      scope: query.scope ?? '',
      code_challenge: query.code_challenge,
      code_challenge_method: query.code_challenge_method,
      state: query.state,
    });
    res.redirect(
      302,
      `${this.urls.dashboardOrigin()}/mcp/admin/authorize?${params.toString()}`,
    );
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('token')
  @HttpCode(200)
  async token(@Req() req: Request, @Res() res: Response): Promise<void> {
    const body = formBody(req.body);
    const fail = (error: string, description: string) => {
      res.status(400).json({ error, error_description: description });
    };
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (body.grant_type === 'authorization_code') {
        const { code, code_verifier, redirect_uri, client_id } = body;
        if (!code || !code_verifier || !redirect_uri || !client_id)
          return fail(
            'invalid_request',
            'code, code_verifier, redirect_uri and client_id are required',
          );
        const client = await requirePlatformClient(
          this.clients,
          client_id,
          redirect_uri,
        );
        res.json(
          oauthTokens(
            await this.auth.exchangeCode({
              code,
              codeVerifier: code_verifier,
              clientId: client.id,
              clientName: client.name,
              redirectUri: redirect_uri,
            }),
          ),
        );
        return;
      }
      if (body.grant_type === 'refresh_token') {
        if (!body.refresh_token)
          return fail('invalid_request', 'refresh_token is required');
        res.json(
          oauthTokens(
            await this.auth.refresh(body.refresh_token, body.client_id),
          ),
        );
        return;
      }
      fail('unsupported_grant_type', 'Unsupported grant_type');
    } catch (error) {
      // Refusals only: an outage must not tell the client to drop its token.
      if (
        !(error instanceof Error) ||
        !('getStatus' in error) ||
        (error as { getStatus(): number }).getStatus() >= 500
      )
        throw error;
      fail('invalid_grant', 'The grant is invalid or expired');
    }
  }

  /** RFC 7009: always 200 for a well-formed request. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('revoke')
  @HttpCode(200)
  async revoke(@Req() req: Request): Promise<Record<string, never>> {
    const body = formBody(req.body);
    const token = body.token ?? body.refresh_token;
    if (token) await this.auth.revokeByRefreshToken(token);
    return {};
  }
}

/** Non-empty string fields of a JSON or urlencoded body. */
function formBody(raw: unknown): Record<string, string | undefined> {
  if (typeof raw !== 'object' || raw === null) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[1].length > 0,
    ),
  );
}

function oauthTokens(tokens: PlatformMcpTokens) {
  return {
    access_token: tokens.accessToken,
    token_type: 'Bearer',
    expires_in: tokens.expiresIn,
    refresh_token: tokens.refreshToken,
    scope: tokens.scope,
  };
}
