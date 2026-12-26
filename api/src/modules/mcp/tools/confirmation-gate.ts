import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import { McpToolResult, type McpContent } from '../mcp.server';
import {
  confirmationIdempotencyKey,
  CONFIRMATION_TTL_SECONDS,
  type ClaimOutcome,
  type ConfirmationScope,
  type ConfirmationStore,
  type PeekOutcome,
} from './confirmation-store';
import { PREVIEW_MESSAGE } from './confirmation';
import { guaranteesNothingDone } from './tool-error';

type Handler = (params: unknown, ctx: AuthContext) => Promise<unknown>;
type Args = Record<string, unknown>;

export interface ConfirmationPolicy {
  /** `live`: a test connection runs directly. */
  when: 'always' | 'live';
  /** Only some calls need it: the tool is registered with the check that tells which. */
  conditional?: true;
  /**
   * Gives a live emission an idempotency key when the caller sent none, so that one confirmation
   * can never issue twice.
   */
  withKey?: (args: Args, key: string) => Args;
  /** `withKey` also in a test connection: what the tool does is real in both environments. */
  keyAlways?: true;
}

const singleKey = (args: Args, key: string): Args =>
  args.idempotency_key ? args : { ...args, idempotency_key: key };

const keyPerItem = (args: Args, key: string): Args => ({
  ...args,
  invoices: Array.isArray(args.invoices)
    ? args.invoices.map((item: unknown, index) =>
        item && typeof item === 'object' && !Array.isArray(item)
          ? singleKey(item as Args, `${key}-${index}`)
          : item,
      )
    : args.invoices,
});

/** Says whether this very call needs a confirmation; only for `conditional` policies. */
export type ConfirmationCheck = (
  args: Args,
  ctx: AuthContext,
) => Promise<boolean>;

const ALWAYS: ConfirmationPolicy = { when: 'always' };

/** The key always comes from the confirmation, whatever the caller sent. */
const KEYED_BY_CONFIRMATION: ConfirmationPolicy = {
  when: 'always',
  withKey: (args, key) => ({ ...args, idempotency_key: key }),
  keyAlways: true,
};

/**
 * Tools annotated as destructive that run without a confirmation, on purpose: both only throw
 * away something that was never issued or sent.
 */
export const UNCONFIRMED_DESTRUCTIVE_TOOLS: ReadonlySet<string> = new Set([
  'import_discard',
  'service_favorite_delete',
]);

/** Every tool that needs a confirmation, by name. */
export const CONFIRMATION_POLICIES: Readonly<
  Record<string, ConfirmationPolicy>
> = {
  accountant_package_send: ALWAYS,
  certificate_replace: ALWAYS,
  company_create_batch: ALWAYS,
  credits_purchase: ALWAYS,
  customer_delete: ALWAYS,
  import_emit: ALWAYS,
  nfe_inutilize: ALWAYS,
  nfse_cancel: ALWAYS,
  nfse_issue_batch: { when: 'always', withKey: keyPerItem },
  nfse_substitute: ALWAYS,
  workspace_settings_update: ALWAYS,
  referral_link_create: ALWAYS,
  referral_payout_request: KEYED_BY_CONFIRMATION,
  team_invitation_cancel: ALWAYS,
  team_invite: ALWAYS,
  team_member_remove: ALWAYS,
  team_member_role_update: ALWAYS,
  workspace_create: KEYED_BY_CONFIRMATION,
  workspace_rename: ALWAYS,
  nfe_correct: { when: 'live' },
  nfe_repeat: { when: 'live', withKey: singleKey },
  nfse_issue: { when: 'live', withKey: singleKey },
  nfse_repeat: { when: 'live', withKey: singleKey },
  nfse_review: { when: 'live' },
  schedule_cancel: { when: 'live' },
  schedule_resume: { when: 'live' },
  schedule_update: { when: 'live' },
  // Replacing the certificate of a company, not sending its first one.
  certificate_upload: { when: 'live', conditional: true },
  // Sending to an address other than the one on the note.
  nfse_email_resend: { when: 'live', conditional: true },
};

const REFUSALS = {
  missing:
    'The confirmation_token is unknown or expired, so nothing was done. Here is a new preview.',
  mismatch:
    'The confirmation_token was not issued for this exact call (arguments, connection, workspace, environment or tool differ), so nothing was done. Here is a new preview.',
  changed:
    'What would be done changed since the preview the person saw (the data, a default or the date), so nothing was done. Here is the new preview: show it again.',
  failed:
    'The first call with this confirmation_token was refused and did nothing. Here is a new preview.',
  none: 'confirm: true needs the confirmation_token of a preview, so nothing was done. Here is a preview.',
};

/** A spent token with nothing to give back: no new preview, so that nothing is done twice. */
const OPEN_OUTCOMES = {
  used: {
    status: 'in_progress',
    done: false,
    message:
      'This confirmation_token was already used and that call is still running or its result was not recorded. Nothing was done now. Check what happened (nfse_list, nfse_get, schedule_get, team_list, referral_list...) before asking for a new preview.',
  },
  unknown: {
    status: 'result_unknown',
    done: false,
    message:
      'This confirmation_token was already used and it is not known whether that call went through. Nothing was done now. Check what happened (nfse_list, nfse_get, schedule_get, team_list, referral_list...) before asking for a new preview.',
  },
} as const;

/**
 * What the person agreed to, for comparing two previews. Left out, because they change on their
 * own without changing what would be done:
 * - `message`: the guidance text of the answer;
 * - the text of `warnings`: it quotes the running revenue of the year (the code stays);
 * - `preview.error_message`: the automatic checks of a note in review rewrite it;
 * - `preview.status` of an emission already done: the note moves on by itself.
 */
export function approvedContent(result: object): unknown {
  const { message: _message, ...rest } = result as Record<string, unknown>;
  const preview = rest.preview as Record<string, unknown> | undefined;
  if (!preview) return rest;
  const { error_message: _error, warnings, ...content } = preview;
  if (content.already_done) delete content.status;
  return {
    ...rest,
    preview: {
      ...content,
      ...(Array.isArray(warnings)
        ? {
            warnings: warnings.map(
              (warning: unknown) =>
                (warning as { code?: string } | null)?.code ?? warning,
            ),
          }
        : {}),
    },
  };
}

/**
 * Puts the confirmation in front of a tool. The handler itself only knows two things: without
 * `confirm: true` it describes, with it it executes. In the cases that need a confirmation it only
 * sees `confirm: true` after a token was claimed, and a token is only claimed when a preview made
 * again right then still shows what the person agreed to.
 */
export function withConfirmation(
  tool: string,
  policy: ConfirmationPolicy,
  store: ConfirmationStore,
  handler: Handler,
  required?: ConfirmationCheck,
): Handler {
  if (policy.conditional && !required)
    throw new Error(`Tool ${tool} needs the check of when to confirm`);
  return async (raw, ctx) => {
    const environment = executionEnvironment(ctx);
    if (policy.when === 'live' && environment !== 'live')
      return handler(raw, ctx);

    const {
      confirm,
      confirmation_token: token,
      ...args
    } = (raw && typeof raw === 'object' ? raw : {}) as Args;
    if (required && !(await required(args, ctx)))
      return handler({ ...args, confirm: true }, ctx);
    const scope: ConfirmationScope = {
      connectionId: ctx.mcpConnectionId ?? '',
      tenantId: ctx.activeTenantId,
      environment,
      tool,
      args,
    };

    let refusal: keyof typeof REFUSALS | undefined;
    let preview: unknown;
    if (confirm === true) {
      if (typeof token !== 'string' || token === '') refusal = 'none';
      else {
        let outcome: ClaimOutcome | PeekOutcome = await store.peek(
          token,
          scope,
        );
        if (outcome.kind === 'pending') {
          try {
            preview = await handler(args, ctx);
          } catch (error) {
            // Unless a simultaneous confirmation just did it, the refusal is the answer.
            outcome = await store.peek(token, scope);
            if (outcome.kind === 'pending') throw error;
          }
          if (outcome.kind === 'pending') {
            if (!isPreview(preview)) return preview;
            outcome = await store.claim(token, scope, approvedContent(preview));
          }
        }
        switch (outcome.kind) {
          case 'claimed': {
            const withKey =
              (environment === 'live' || policy.keyAlways) && policy.withKey
                ? policy.withKey(args, confirmationIdempotencyKey(token))
                : args;
            let result: unknown;
            try {
              result = await handler({ ...withKey, confirm: true }, ctx);
            } catch (error) {
              await store.fail(
                token,
                guaranteesNothingDone(error) ? 'failed' : 'unknown',
              );
              throw error;
            }
            await store.complete(token, serialize(result));
            return result;
          }
          case 'done':
            return replay(outcome.result);
          case 'used':
          case 'unknown':
            return OPEN_OUTCOMES[outcome.kind];
          default:
            refusal = outcome.kind;
        }
      }
    }

    preview ??= await handler(args, ctx);
    if (!isPreview(preview)) return preview;
    return {
      ...preview,
      message: refusal
        ? `${REFUSALS[refusal]} ${PREVIEW_MESSAGE}`
        : // A tool may say why it cannot be confirmed (nothing to send, for example).
          preview.message,
      confirmation_token: await store.issue(scope, approvedContent(preview)),
      confirmation_expires_in_seconds: CONFIRMATION_TTL_SECONDS,
    };
  };
}

function isPreview(
  result: unknown,
): result is { status: 'preview'; message: string } {
  return (
    typeof result === 'object' &&
    result !== null &&
    (result as { status?: unknown }).status === 'preview'
  );
}

function serialize(result: unknown): string {
  return JSON.stringify(
    result instanceof McpToolResult
      ? { content: result.content }
      : { value: result },
  );
}

/** The first result again, marked so that it is not counted as a new action. */
function replay(stored: string): unknown {
  const saved = JSON.parse(stored) as {
    content?: McpContent[];
    value?: object;
  };
  return saved.content
    ? new McpToolResult(saved.content)
    : { ...saved.value, confirmation_replayed: true };
}
