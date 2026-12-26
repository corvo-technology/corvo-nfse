import { HttpException, HttpStatus } from '@nestjs/common';
import type { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';

/** Protection against runaway creation, per account; it is not a product limit. */
const CREATIONS_PER_HOUR = 20;

/** One count per person, shared by the dashboard and the connected assistants. */
export async function assertWorkspaceCreationRate(
  limiter: Pick<RedisRateLimiter, 'check'>,
  authUserId: string,
): Promise<void> {
  const limit = await limiter.check(`workspace-create:user:${authUserId}`, {
    max: CREATIONS_PER_HOUR,
    windowMs: 3_600_000,
  });
  if (!limit.allowed)
    throw new HttpException(
      { code: 'ERROR_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
}

/** Enough to register a system's existing clients. */
const API_CREATIONS_PER_MINUTE = 60;

export async function assertApiWorkspaceCreationRate(
  limiter: Pick<RedisRateLimiter, 'check'>,
  apiKeyId: string,
): Promise<void> {
  const limit = await limiter.check(`workspace-create:key:${apiKeyId}`, {
    max: API_CREATIONS_PER_MINUTE,
    windowMs: 60_000,
  });
  if (!limit.allowed)
    throw new HttpException(
      { code: 'ERROR_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
}
