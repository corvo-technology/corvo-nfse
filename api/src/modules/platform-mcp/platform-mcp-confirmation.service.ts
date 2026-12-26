import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import type Redis from 'ioredis';
import type { RedisConfig } from '@/infra/config/configuration';
import { REDIS_CLIENT } from '@/infra/redis/redis.constants';
import { buildRedisKey } from '@/infra/redis/redis-key.util';
import { canonicalSerialize } from '@/modules/security/otp/domain/otp-hmac';
import { CONFIRMATION_TTL_SECONDS } from './platform-mcp.constants';

export interface ConfirmationScope {
  connectionId: string;
  tool: string;
  args: Record<string, unknown>;
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const fingerprint = (scope: ConfirmationScope) =>
  sha256(canonicalSerialize(scope));

/**
 * One-time tokens of the two-step writes: bound to the connection, the tool and
 * the exact arguments of the preview.
 */
@Injectable()
export class PlatformMcpConfirmationService {
  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService,
  ) {}

  async issue(scope: ConfirmationScope): Promise<string> {
    const token = randomBytes(24).toString('base64url');
    await this.redis.set(
      this.key(token),
      fingerprint(scope),
      'EX',
      CONFIRMATION_TTL_SECONDS,
    );
    return token;
  }

  /** Any attempt burns the token, matching or not. */
  async consume(token: string, scope: ConfirmationScope): Promise<boolean> {
    return (await this.redis.getdel(this.key(token))) === fingerprint(scope);
  }

  private key(token: string): string {
    const { keyPrefix } = this.config.getOrThrow<RedisConfig>('redis');
    return buildRedisKey(keyPrefix, 'platform-mcp', `confirm:${sha256(token)}`);
  }
}
