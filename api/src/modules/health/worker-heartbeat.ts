import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import type { RedisConfig } from '@/infra/config/configuration';
import { REDIS_CLIENT } from '@/infra/redis/redis.constants';

export const HEARTBEAT_EVERY_MS = 10_000;
/** A worker silent for this long counts as stopped. */
export const HEARTBEAT_TTL_MS = 60_000;

export function workerHeartbeatKey(config: ConfigService): string {
  return `${config.getOrThrow<RedisConfig>('redis').keyPrefix}:ops:worker:heartbeat`;
}

/**
 * Worker only: says "alive" in Redis with a short expiry, so the API can tell when no worker is
 * running. Shared by every worker and never deleted on shutdown: another one may be up.
 */
@Injectable()
export class WorkerHeartbeat
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(WorkerHeartbeat.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.timer = setInterval(() => void this.beat(), HEARTBEAT_EVERY_MS);
    this.timer.unref();
    await this.beat();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async beat(): Promise<void> {
    try {
      await this.redis.set(
        workerHeartbeatKey(this.config),
        String(Date.now()),
        'PX',
        HEARTBEAT_TTL_MS,
      );
    } catch (error: unknown) {
      this.logger.warn({ err: error }, 'Could not record the worker heartbeat');
    }
  }
}
