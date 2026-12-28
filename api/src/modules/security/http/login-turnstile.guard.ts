import {
  BadGatewayException,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type {
  AppConfig,
  AppConfiguration,
  TurnstileConfig,
} from '@/infra/config/configuration';
import { resolveClientIp } from '@/shared/http/client-ip';
import {
  TurnstileVerificationService,
  type TurnstileVerificationResult,
} from '../application/turnstile-verification.service';
import { recordHumanProofEvent } from '../observability/security.metrics';

/** The action the login page's widget declares. */
export const LOGIN_TURNSTILE_ACTION = 'login';
export const LOGIN_TURNSTILE_TIMEOUT_MS = 3_000;
/** Turnstile tokens are never longer; anything bigger is not sent to Cloudflare. */
const MAX_TOKEN_LENGTH = 2048;
/** Answers that say nothing about the token: the problem is on the server side of the check. */
const NOT_ABOUT_THE_TOKEN = new Set([
  'internal-error',
  'bad-request',
  'missing-input-secret',
  'invalid-input-secret',
]);

/**
 * Turnstile proof for the e-mail login code, in the `x-turnstile-token` header. Off unless
 * `TURNSTILE_LOGIN_ENABLED`. A bad token is refused; a check that cannot be made lets the
 * login go on (the rate limits still apply). Logs carry no e-mail or IP.
 */
@Injectable()
export class LoginTurnstileGuard implements CanActivate {
  private readonly logger = new Logger(LoginTurnstileGuard.name);

  constructor(
    private readonly turnstile: TurnstileVerificationService,
    private readonly config: ConfigService<AppConfiguration>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const settings = this.config.get<TurnstileConfig>('turnstile');
    if (!settings?.loginEnabled) return true;

    const development =
      this.config.get<AppConfig>('app')?.nodeEnv === 'development';
    if (development && settings.developmentBypassEnabled) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers['x-turnstile-token'];
    const token = (Array.isArray(header) ? header[0] : header)?.trim();
    if (!token) {
      recordHumanProofEvent('proof_missing', LOGIN_TURNSTILE_ACTION);
      throw new ForbiddenException({
        code: 'HUMAN_VERIFICATION_REQUIRED',
        message: 'Human verification required',
      });
    }
    if (token.length > MAX_TOKEN_LENGTH) this.refuse();

    return this.check(token, resolveClientIp(request), settings, development);
  }

  private async check(
    token: string,
    remoteIp: string | undefined,
    settings: TurnstileConfig,
    development: boolean,
  ): Promise<true> {
    let result: TurnstileVerificationResult;
    try {
      result = await this.turnstile.verify({
        token,
        remoteIp,
        timeoutMs: LOGIN_TURNSTILE_TIMEOUT_MS,
      });
    } catch (error) {
      if (!(error instanceof BadGatewayException)) throw error;
      return this.letThrough(['unreachable']);
    }

    if (!result.success) {
      const codes = result.errorCodes;
      if (
        codes.length > 0 &&
        codes.every((code) => NOT_ABOUT_THE_TOKEN.has(code))
      ) {
        return this.letThrough(codes);
      }
      this.refuse();
    }
    // In development the service accepts anything and reports no action or hostname.
    if (
      !development &&
      (result.action !== LOGIN_TURNSTILE_ACTION ||
        !settings.allowedHostnames.includes(
          result.hostname?.toLowerCase() ?? '',
        ))
    ) {
      this.refuse();
    }
    recordHumanProofEvent('inline_proof_consumed', LOGIN_TURNSTILE_ACTION);
    return true;
  }

  private letThrough(reasons: string[]): true {
    recordHumanProofEvent('proof_unavailable_allowed', LOGIN_TURNSTILE_ACTION);
    this.logger.warn({ event: 'login_human_check_unavailable', reasons });
    return true;
  }

  private refuse(): never {
    recordHumanProofEvent('inline_verification_failed', LOGIN_TURNSTILE_ACTION);
    throw new ForbiddenException({
      code: 'HUMAN_VERIFICATION_INVALID',
      message: 'Invalid or expired human verification',
    });
  }
}
