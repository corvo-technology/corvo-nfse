import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '@/infra/redis/redis.service';
import { McpToolError } from './tool-error';

/** How long a preview can be confirmed, and then how long its result can be asked for again. */
export const CONFIRMATION_TTL_SECONDS = 600;
const REDIS_TIMEOUT_MS = 2000;

/** What a token is valid for. Any difference makes the confirmation fail. */
export interface ConfirmationScope {
  connectionId: string;
  tenantId: string;
  environment: string;
  tool: string;
  args: Record<string, unknown>;
}

export type ClaimOutcome =
  /** This call, and only this one, may execute. */
  | { kind: 'claimed' }
  /** Already executed: the first result. */
  | { kind: 'done'; result: string }
  /** Claimed, with no result yet: still running, or its result was never saved. */
  | { kind: 'used' }
  /** The execution failed in a way that does not tell whether it did anything. */
  | { kind: 'unknown' }
  /** The execution was refused before doing anything. */
  | { kind: 'failed' }
  /** What would be done is not what the preview showed. The token is dropped. */
  | { kind: 'changed' }
  | { kind: 'missing' }
  | { kind: 'mismatch' };

/** What a token looks like before anyone tries to execute it. */
export type PeekOutcome =
  | { kind: 'pending' }
  | Exclude<ClaimOutcome, { kind: 'claimed' } | { kind: 'changed' }>;

const ISSUE = `
redis.call('HSET', KEYS[1], 'fingerprint', ARGV[1], 'state', 'pending', 'preview', ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

// A spent token answers for itself before the arguments are compared: whatever is sent with it,
// nobody should be handed a new one while the outcome of the first call is open.
const STATE = `
local entry = redis.call('HMGET', KEYS[1], 'fingerprint', 'state', 'result', 'preview')
if not entry[1] then return {'missing'} end
if (entry[2] == 'used' and not entry[3]) or entry[2] == 'unknown' then return {entry[2]} end
if entry[1] ~= ARGV[1] then return {'mismatch'} end
if entry[3] then return {'done', entry[3]} end
if entry[2] ~= 'pending' then return {entry[2]} end`;

const PEEK = `${STATE}
return {'pending'}`;

const CLAIM = `${STATE}
if entry[4] ~= ARGV[3] then
  redis.call('DEL', KEYS[1])
  return {'changed'}
end
redis.call('HSET', KEYS[1], 'state', 'used')
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return {'claimed'}`;

const COMPLETE = `
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'result', ARGV[1]) end
return 1`;

const FAIL = `
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'state', ARGV[1]) end
return 1`;

/** JSON with sorted keys, so that the same arguments always give the same text. */
export function canonicalJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** A short fingerprint of a long list, so that a preview changes with any line of it. */
export const contentDigest = (value: unknown): string =>
  createHash('sha256').update(canonicalJson(value)).digest('hex');

/**
 * Single-use confirmation tokens in Redis. Only the hash of the token is stored, and the
 * arguments and the preview only as HMACs keyed by the token (the arguments may carry a
 * certificate password).
 * There is no fallback: when Redis does not answer, nothing is confirmed.
 */
@Injectable()
export class ConfirmationStore {
  private readonly logger = new Logger(ConfirmationStore.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  /** `preview` is what the person is shown: only that may be executed with this token. */
  async issue(scope: ConfirmationScope, preview: unknown): Promise<string> {
    const token = `cfm_${randomBytes(24).toString('base64url')}`;
    await this.run(
      ISSUE,
      token,
      sign(token, scope),
      CONFIRMATION_TTL_SECONDS * 1000,
      sign(token, preview),
    );
    return token;
  }

  /** The state of a token, without spending it. */
  async peek(token: string, scope: ConfirmationScope): Promise<PeekOutcome> {
    const [kind, result] = (await this.run(
      PEEK,
      token,
      sign(token, scope),
    )) as [string, string?];
    return outcomeOf<PeekOutcome>(kind, result);
  }

  /** Atomic: of two simultaneous calls with one token, only one gets `claimed`. */
  async claim(
    token: string,
    scope: ConfirmationScope,
    preview: unknown,
  ): Promise<ClaimOutcome> {
    const [kind, result] = (await this.run(
      CLAIM,
      token,
      sign(token, scope),
      CONFIRMATION_TTL_SECONDS * 1000,
      sign(token, preview),
    )) as [string, string?];
    return outcomeOf<ClaimOutcome>(kind, result);
  }

  /** Keeps the result of the executed call. Best effort: the token is already spent. */
  async complete(token: string, result: string): Promise<void> {
    try {
      await this.run(COMPLETE, token, result);
    } catch {
      this.logger.warn({ event: 'mcp_confirmation_result_not_saved' });
    }
  }

  /** `failed`: nothing was done. `unknown`: it may have been. Best effort, like `complete`. */
  async fail(token: string, state: 'failed' | 'unknown'): Promise<void> {
    try {
      await this.run(FAIL, token, state);
    } catch {
      this.logger.warn({ event: 'mcp_confirmation_result_not_saved' });
    }
  }

  private async run(
    script: string,
    token: string,
    ...args: (string | number)[]
  ): Promise<unknown> {
    const prefix = this.config.get<string>('redis.keyPrefix') ?? 'corvo';
    const key = `${prefix}:mcp:confirm:${createHash('sha256').update(token).digest('hex')}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.redis.getClient().eval(script, 1, key, ...args),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Redis timed out')),
            REDIS_TIMEOUT_MS,
          );
        }),
      ]);
    } catch (error) {
      this.logger.error({
        event: 'mcp_confirmation_store_unavailable',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw new McpToolError(
        'CONFIRMATION_UNAVAILABLE: the confirmation service is not available now, so nothing was done. Try again in a moment.',
        { cause: error },
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The script answers the kind of outcome and, for `done`, the stored result. */
const outcomeOf = <T>(kind: string, result: string | undefined): T =>
  (kind === 'done' ? { kind, result } : { kind }) as T;

function sign(token: string, value: unknown): string {
  return createHmac('sha256', token).update(canonicalJson(value)).digest('hex');
}

/** The idempotency key of an emission confirmed with this token. */
export function confirmationIdempotencyKey(token: string): string {
  return `mcpc-${createHash('sha256').update(`idempotency:${token}`).digest('hex').slice(0, 32)}`;
}
