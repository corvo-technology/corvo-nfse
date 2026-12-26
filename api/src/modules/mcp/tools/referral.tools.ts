import { HttpException, HttpStatus } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, validate } from 'class-validator';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { AuthUserService } from '@/modules/auth/application/auth-user.service';
import type { ReferralAccountService } from '@/modules/referrals/application/referral-account.service';
import type { ReferralRulesService } from '@/modules/referrals/application/referral-rules.service';
import {
  AcceptReferralTermsDto,
  ReferralPayoutDto,
  ReferralPixCodeDto,
} from '@/modules/referrals/http/referrals.dto';
import {
  maskPixKey,
  normalizePixKey,
} from '@/modules/referrals/domain/pix-key';
import type { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import type { McpUrlService } from '../mcp-urls.service';
import {
  CONFIRM_NOTE,
  CONFIRMATION_PROPERTIES,
  previewResult,
} from './confirmation';
import { invalidInput } from './tool-input-errors';
import { McpToolError, withErrorCode } from './tool-error';

export interface ReferralDeps {
  referrals: ReferralAccountService;
  rules: ReferralRulesService;
  users: Pick<AuthUserService, 'findById'>;
  limiter: Pick<RedisRateLimiter, 'check'>;
  urls: Pick<McpUrlService, 'dashboardOrigin'>;
}

const PERSONAL =
  "It is the person's own referral program, the same in every workspace.";

export const REFERRAL_SUMMARY_TOOL = {
  name: 'referral_summary',
  description: `Referral program of the person: the referral link (when it already exists), the balance available to withdraw, the amounts still waiting to be released and the rules in force (rates, waiting period, minimum payout). ${PERSONAL}`,
  inputSchema: { type: 'object', properties: {} },
} as const;

export const REFERRAL_LIST_TOOL = {
  name: 'referral_list',
  description: `People the person referred, the commissions and the payouts, with names and Pix keys masked as on the dashboard. Amounts are in cents. ${PERSONAL}`,
  inputSchema: { type: 'object', properties: {} },
} as const;

export const REFERRAL_LINK_CREATE_TOOL = {
  name: 'referral_link_create',
  description:
    'Create (or return) the referral link of the person. The person has to accept the program terms first: call without terms_version to get the rules, the address of the terms and their version; show them to the person and ask whether they accept. NEVER accept the terms for the person. Only after they say they accept, call with that terms_version.' +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      terms_version: {
        type: 'string',
        description: 'Version of the terms the person read and accepted',
      },
      ...CONFIRMATION_PROPERTIES,
    },
  },
} as const;

export const REFERRAL_PAYOUT_CODE_TOOL = {
  name: 'referral_payout_code',
  description:
    'E-mail the person the 6-digit code that confirms a payout to a Pix key. The code only works for that key and is never returned here: ask the person to read it from their e-mail. Then call referral_payout_request with the same pix_key, the challenge_id and the code. The waiting time and limits between codes are those of the dashboard.',
  inputSchema: {
    type: 'object',
    properties: {
      pix_key: {
        type: 'string',
        description: 'CPF, CNPJ, e-mail, +55 phone or random key',
      },
    },
    required: ['pix_key'],
  },
} as const;

export const REFERRAL_PAYOUT_REQUEST_TOOL = {
  name: 'referral_payout_request',
  description:
    'Ask for a payout of the whole available referral balance by Pix. It always needs the code that referral_payout_code e-mailed to the person, even for the saved key. The Pix is made by hand by the Corvo team afterwards.' +
    CONFIRM_NOTE,
  inputSchema: {
    type: 'object',
    properties: {
      pix_key: {
        type: 'string',
        description:
          'The same key sent to referral_payout_code; omit it for the saved key',
      },
      challenge_id: {
        type: 'string',
        description: 'challenge_id returned by referral_payout_code',
      },
      code: {
        type: 'string',
        description: '6 digits the person read in their e-mail',
      },
      ...CONFIRMATION_PROPERTIES,
    },
    required: ['challenge_id', 'code'],
  },
} as const;

/** The per-person limits of the dashboard routes, which there are request throttles. */
async function limit(
  limiter: ReferralDeps['limiter'],
  action: string,
  authUserId: string,
  max: number,
) {
  const result = await limiter.check(`referral:${action}:user:${authUserId}`, {
    max,
    windowMs: 60_000,
  });
  if (!result.allowed)
    throw new HttpException(
      { code: 'ERROR_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
}

async function input<T extends object>(
  type: new () => T,
  raw: Record<string, unknown>,
): Promise<T> {
  const params = plainToInstance(type, raw);
  const errors = await validate(params);
  if (errors.length > 0) throw invalidInput(errors);
  return params;
}

/** The e-mail only goes to the person of the connection, never to one from the arguments. */
async function person(users: ReferralDeps['users'], ctx: AuthContext) {
  const user = await users.findById(ctx.authUserId);
  if (!user) throw new McpToolError('Sign in to Corvo again');
  return { id: user.id, email: user.email };
}

export function createReferralSummaryHandler(deps: ReferralDeps) {
  return async (_params: unknown, ctx: AuthContext) => {
    const summary = await deps.referrals.summary(ctx.authUserId);
    const { rules, balance } = summary;
    return {
      link: summary.code
        ? `${deps.urls.dashboardOrigin()}/r/${summary.code}`
        : null,
      terms_accepted: summary.termsAccepted,
      terms_version: rules.termsVersion,
      terms_url: `${deps.urls.dashboardOrigin()}/referral-terms`,
      pix_key_mask: summary.pixKeyMask,
      balance,
      signups: summary.signups,
      paying: summary.paying,
      rules,
    };
  };
}

export function createReferralListHandler(deps: ReferralDeps) {
  return async (_params: unknown, ctx: AuthContext) => ({
    referred: await deps.referrals.referred(ctx.authUserId),
    commissions: await deps.referrals.commissions(ctx.authUserId),
    payouts: await deps.referrals.payouts(ctx.authUserId),
  });
}

class LinkInput {
  @IsOptional() @IsString() @IsNotEmpty() terms_version?: string;
}

export function createReferralLinkHandler(deps: ReferralDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    const params = await input(LinkInput, args);
    const summary = await deps.referrals.summary(ctx.authUserId);
    const link = (code: string) => `${deps.urls.dashboardOrigin()}/r/${code}`;
    if (summary.code)
      return { status: 'done', done: true, link: link(summary.code) };

    const { rules } = summary;
    if (params.terms_version !== rules.termsVersion)
      return {
        status: 'terms_required',
        done: false,
        message: params.terms_version
          ? 'That is not the version in force, so nothing was done. Show the person the current terms and ask again whether they accept.'
          : 'Nothing was done. Show the person the rules and the terms and ask whether they accept. Never accept for them. Only if they do, call again with terms_version.',
        terms_url: `${deps.urls.dashboardOrigin()}/referral-terms`,
        terms_version: rules.termsVersion,
        rules,
      };
    if (args.confirm !== true)
      return previewResult({
        action: 'referral_link_create',
        accepts_terms_version: rules.termsVersion,
        terms_url: `${deps.urls.dashboardOrigin()}/referral-terms`,
        rules,
      });

    const { termsVersion } = await input(AcceptReferralTermsDto, {
      termsVersion: params.terms_version,
    });
    await limit(deps.limiter, 'link', ctx.authUserId, 20);
    const { code } = await withErrorCode(() =>
      deps.referrals.acceptAndGetCode(ctx.authUserId, termsVersion),
    );
    return { status: 'done', done: true, link: link(code) };
  };
}

export function createReferralPayoutCodeHandler(deps: ReferralDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    const { pixKey } = await input(ReferralPixCodeDto, {
      pixKey: args.pix_key,
    });
    await limit(deps.limiter, 'pix-code', ctx.authUserId, 5);
    const user = await person(deps.users, ctx);
    const issued = await withErrorCode(() =>
      deps.referrals.sendPixKeyCode(user, pixKey),
    );
    const key = normalizePixKey(pixKey);
    return {
      challenge_id: issued.challengeId,
      expires_at: issued.expiresAt,
      resend_available_at: issued.resendAvailableAt,
      pix_key_mask: key ? maskPixKey(key) : null,
      message:
        'The code was e-mailed to the person. Ask them for it; it is not available here.',
    };
  };
}

export function createReferralPayoutRequestHandler(deps: ReferralDeps) {
  return async (raw: unknown, ctx: AuthContext) => {
    const args = (raw ?? {}) as Record<string, unknown>;
    if (!args.code || !args.challenge_id)
      throw new McpToolError(
        'REFERRAL_CODE_REQUIRED: call referral_payout_code first and ask the person for the code sent by e-mail',
        { nothingDone: true },
      );
    const params = await input(ReferralPayoutDto, {
      pixKey: args.pix_key,
      challengeId: args.challenge_id,
      code: args.code,
    });

    if (args.confirm !== true) {
      const preview = await withErrorCode(() =>
        deps.referrals.previewPayout(ctx.authUserId, params.pixKey),
      );
      return previewResult({
        action: 'referral_payout_request',
        amount_cents: preview.amountCents,
        pix_key_mask: preview.pixKeyMask,
      });
    }
    await limit(deps.limiter, 'payout', ctx.authUserId, 10);
    const user = await person(deps.users, ctx);
    const payout = await withErrorCode(() =>
      deps.referrals.requestPayout(user, {
        ...params,
        requireCode: true,
        // Set by the confirmation gate: one confirmation can never ask twice.
        idempotencyKey: String(args.idempotency_key),
      }),
    );
    return { status: 'done', done: true, payout };
  };
}
