import {
  Injectable,
  NotFoundException,
  type NestMiddleware,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** With PLATFORM_MCP_ENABLED off, every route answers 404, before any guard. */
@Injectable()
export class PlatformMcpEnabledMiddleware implements NestMiddleware {
  constructor(private readonly config: ConfigService) {}

  use(_req: unknown, _res: unknown, next: () => void): void {
    if (this.config.get<boolean>('PLATFORM_MCP_ENABLED') !== true)
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Resource not found',
      });
    next();
  }
}
