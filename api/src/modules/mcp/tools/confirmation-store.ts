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
  /** Already used, with no result to give back (still running, or it failed). */
  | { kind: 'used' }
  | { kind: 'missing' }
  | { kind: 'mismatch' };

const ISSUE = `
redis.call('HSET', KEYS[1], 'fingerprint', ARGV[1], 'state', 'pending')
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

const CLAIM = `
local entry = redis.call('HMGET', KEYS[1], 'fingerprint', 'state', 'result')
if not entry[1] then return {'missing'} end
if entry[1] ~= ARGV[1] then return {'mismatch'} end
if entry[2] == 'pending' then
  redis.call('HSET', KEYS[1], 'state', 'used')
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  return {'claimed'}
end
if entry[3] then return {'done', entry[3]} end
return {'used'}`;

const COMPLETE = `
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('HSET', KEYS[1], 'result', ARGV[1]) end
return 1`;

/** JSON with sorted keys, so that the same arguments always give the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/**
 * Single-use confirmation tokens in Redis. Only the hash of the token is stored, and the
 * arguments only as an HMAC keyed by the token (they may carry a certificate password).
 * There is no fallback: when Redis does not answer, nothing is confirmed.
 */
@Injectable()
export class ConfirmationStore {
  private readonly logger = new Logger(ConfirmationStore.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  async issue(scope: ConfirmationScope): Promise<string> {
    const token = `cfm_${randomBytes(24).toString('base64url')}`;
    await this.run(
      ISSUE,
      token,
      fingerprint(token, scope),
      CONFIRMATION_TTL_SECONDS * 1000,
    );
    return token;
  }

  /** Atomic: of two simultaneous calls with one token, only one gets `claimed`. */
  async claim(token: string, scope: ConfirmationScope): Promise<ClaimOutcome> {
    const [kind, result] = (await this.run(
      CLAIM,
      token,
      fingerprint(token, scope),
      CONFIRMATION_TTL_SECONDS * 1000,
    )) as [ClaimOutcome['kind'], string?];
    return kind === 'done' ? { kind, result: result as string } : { kind };
  }

  /** Keeps the result of the executed call. Best effort: the token is already spent. */
  async complete(token: string, result: string): Promise<void> {
    try {
      await this.run(COMPLETE, token, result);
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

function fingerprint(token: string, scope: ConfirmationScope): string {
  return createHmac('sha256', token).update(canonicalJson(scope)).digest('hex');
}

/** The idempotency key of an emission confirmed with this token. */
export function confirmationIdempotencyKey(token: string): string {
  return `mcpc-${createHash('sha256').update(`idempotency:${token}`).digest('hex').slice(0, 32)}`;
}
