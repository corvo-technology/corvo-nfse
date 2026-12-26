import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import { IOAuthClientRepository } from '@/modules/auth/domain/oauth-client.repository';
import { PlatformAdminAuditRepository } from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import {
  PlatformAdminRoute,
  type RequestWithPlatformAdmin,
} from '@/modules/platform-admin/platform-admin.guard';
import { OtpChallengeService } from '@/modules/security/otp/application/otp-challenge.service';
import { OtpFlowService } from '@/modules/security/otp/application/otp-flow.service';
import { canonicalSerialize } from '@/modules/security/otp/domain/otp-hmac';
import { resolveClientIp } from '@/shared/http/client-ip';
import { data } from '@/shared/http/response';
import { PlatformMcpAuthService } from './platform-mcp-auth.service';
import { requirePlatformClient } from './platform-mcp-oauth.controller';
import {
  PLATFORM_MCP_SCOPES,
  PLATFORM_SCOPE_READ,
  parsePlatformScopes,
} from './platform-mcp.constants';
import {
  PlatformConsentCodeDto,
  PlatformConsentDecisionDto,
  PlatformConsentRequestDto,
} from './platform-mcp.dto';

/**
 * Consent of the admin MCP, used by `/mcp/admin/authorize`. Only a cookie session
 * (with CSRF) of a platform admin: everyone else gets 404. Approving needs a fresh
 * code sent by e-mail, bound to this authorization request and its scopes.
 */
@PlatformAdminRoute()
@Controller('platform/mcp-consent')
export class PlatformMcpConsentController {
  constructor(
    @Inject(IOAuthClientRepository)
    private readonly clients: IOAuthClientRepository,
    private readonly auth: PlatformMcpAuthService,
    private readonly otp: OtpFlowService,
    private readonly challenges: OtpChallengeService,
    private readonly audit: PlatformAdminAuditRepository,
  ) {}

  @Get()
  async context(@Query() query: PlatformConsentRequestDto) {
    const client = await requirePlatformClient(
      this.clients,
      query.client_id,
      query.redirect_uri,
    );
    const url = new URL(query.redirect_uri);
    return data({
      client: { id: client.id, name: client.name },
      redirect_host: url.host || `${url.protocol}//`,
      scopes: PLATFORM_MCP_SCOPES.map((name) => ({
        name,
        required: name === PLATFORM_SCOPE_READ,
      })),
    });
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('code')
  @HttpCode(202)
  async code(
    @Body() body: PlatformConsentCodeDto,
    @Req() req: RequestWithPlatformAdmin,
  ) {
    await requirePlatformClient(
      this.clients,
      body.client_id,
      body.redirect_uri,
    );
    const actor = req.platformAdmin!;
    try {
      const issued = await this.otp.request({
        ...this.otpScope(actor, body, body.scopes),
        requestIp: resolveClientIp(req),
      });
      return data({
        challengeId: issued.challengeId,
        targetMasked: issued.targetMasked,
        resendAvailableAt: new Date(issued.resendAvailableAt).toISOString(),
      });
    } catch (error) {
      throw toHttp(error);
    }
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  async decide(
    @Body() body: PlatformConsentDecisionDto,
    @Req() req: RequestWithPlatformAdmin,
  ) {
    const client = await requirePlatformClient(
      this.clients,
      body.client_id,
      body.redirect_uri,
    );
    const target = new URL(body.redirect_uri);
    target.searchParams.set('state', body.state);
    if (body.decision === 'deny') {
      target.searchParams.set('error', 'access_denied');
      return data({ redirect_url: target.toString() });
    }

    const actor = req.platformAdmin!;
    const scopes = parsePlatformScopes(body.scopes?.join(' '));
    const verified =
      body.challenge_id && body.otp_code
        ? await this.challenges.verify({
            ...this.otpScope(actor, body, scopes),
            challengeId: body.challenge_id,
            code: body.otp_code,
          })
        : null;
    if (!verified?.valid)
      throw new BadRequestException({
        code: 'OTP_INVALID_OR_EXPIRED',
        message: 'Invalid or expired verification code',
      });

    // No audit, no grant.
    await this.audit.insert({
      actorUserId: actor.authUserId,
      actorEmail: actor.email,
      action: 'mcp.consent_approved',
      success: true,
      ipHash: actor.ipHash,
      payload: { origin: 'mcp', scopes },
    });
    target.searchParams.set(
      'code',
      await this.auth.createAuthorizationCode({
        clientId: client.id,
        authUserId: actor.authUserId,
        redirectUri: body.redirect_uri,
        scopes,
        codeChallenge: body.code_challenge,
      }),
    );
    return data({ redirect_url: target.toString() });
  }

  /** The code only works for this person, this request and these scopes. */
  private otpScope(
    actor: { authUserId: string; email: string },
    body: PlatformConsentRequestDto,
    scopes: string[],
  ) {
    const contextId = createHash('sha256')
      .update(
        canonicalSerialize({
          clientId: body.client_id,
          redirectUri: body.redirect_uri,
          state: body.state,
          codeChallenge: body.code_challenge,
          scopes: parsePlatformScopes(scopes.join(' ')),
        }),
      )
      .digest('hex');
    return {
      audience: 'authenticated' as const,
      productKey: 'corvo',
      channel: 'email' as const,
      purpose: 'platform_mcp_consent' as const,
      subjectId: actor.authUserId,
      target: actor.email,
      contextId,
    };
  }
}

/** The OTP errors carry their own status and code, but are not HTTP exceptions. */
function toHttp(error: unknown): unknown {
  const { statusCode, code } = error as { statusCode?: number; code?: string };
  return typeof statusCode === 'number' && code
    ? new HttpException(
        { code, message: 'Could not send the verification code' },
        statusCode,
      )
    : error;
}
