import type { AuthContext } from '@/modules/auth/auth-context';
import { executionEnvironment } from '@/modules/auth/execution-environment.guard';
import { McpToolResult, type McpContent } from '../mcp.server';
import {
  confirmationIdempotencyKey,
  CONFIRMATION_TTL_SECONDS,
  type ClaimOutcome,
  type ConfirmationScope,
  type ConfirmationStore,
} from './confirmation-store';
import { PREVIEW_MESSAGE } from './confirmation';

type Handler = (params: unknown, ctx: AuthContext) => Promise<unknown>;
type Args = Record<string, unknown>;

export interface ConfirmationPolicy {
  /** `live`: a test connection runs directly. */
  when: 'always' | 'live';
  /**
   * Gives a live emission an idempotency key when the caller sent none, so that one confirmation
   * can never issue twice.
   */
  withKey?: (args: Args, key: string) => Args;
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

const ALWAYS: ConfirmationPolicy = { when: 'always' };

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
  nfe_correct: { when: 'live' },
  nfe_repeat: { when: 'live', withKey: singleKey },
  nfse_issue: { when: 'live', withKey: singleKey },
  nfse_repeat: { when: 'live', withKey: singleKey },
};

const REFUSALS: Record<string, string> = {
  missing:
    'The confirmation_token is unknown or expired, so nothing was done. Here is a new preview.',
  mismatch:
    'The confirmation_token was not issued for this exact call (arguments, connection, workspace, environment or tool differ), so nothing was done. Here is a new preview.',
  used: 'This confirmation_token was already used, so nothing was done now. The first call may still be running or may have gone through: check (nfse_list, nfse_get...) before confirming this new preview.',
  none: 'confirm: true needs the confirmation_token of a preview, so nothing was done. Here is a preview.',
};

/**
 * Puts the confirmation in front of a tool. The handler itself only knows two things: without
 * `confirm: true` it describes, with it it executes. It only ever sees `confirm: true` here after a
 * token was claimed.
 */
export function withConfirmation(
  tool: string,
  policy: ConfirmationPolicy,
  store: ConfirmationStore,
  handler: Handler,
): Handler {
  return async (raw, ctx) => {
    const environment = executionEnvironment(ctx);
    if (policy.when === 'live' && environment !== 'live')
      return handler(raw, ctx);

    const {
      confirm,
      confirmation_token: token,
      ...args
    } = (raw && typeof raw === 'object' ? raw : {}) as Args;
    const scope: ConfirmationScope = {
      connectionId: ctx.mcpConnectionId ?? '',
      tenantId: ctx.activeTenantId,
      environment,
      tool,
      args,
    };

    let refusal: ClaimOutcome['kind'] | 'none' | undefined;
    if (confirm === true) {
      if (typeof token !== 'string' || token === '') refusal = 'none';
      else {
        const claim = await store.claim(token, scope);
        if (claim.kind === 'claimed') {
          const withKey =
            environment === 'live' && policy.withKey
              ? policy.withKey(args, confirmationIdempotencyKey(token))
              : args;
          const result = await handler({ ...withKey, confirm: true }, ctx);
          await store.complete(token, serialize(result));
          return result;
        }
        if (claim.kind === 'done') return replay(claim.result);
        refusal = claim.kind;
      }
    }

    const preview = await handler(args, ctx);
    if (!isPreview(preview)) return preview;
    return {
      ...preview,
      message: refusal
        ? `${REFUSALS[refusal]} ${PREVIEW_MESSAGE}`
        : // A tool may say why it cannot be confirmed (nothing to send, for example).
          preview.message,
      confirmation_token: await store.issue(scope),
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
