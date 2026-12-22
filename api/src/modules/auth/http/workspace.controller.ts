import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpException,
  HttpStatus,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiHeader, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponses } from '@/infra/openapi/swagger';
import { data } from '@/shared/http/response';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import type { RequestWithAuthContext } from '../auth-context';
import { AuthUserService } from '../application/auth-user.service';
import { CookieSessionService } from '../application/cookie-session.service';
import { WorkspaceService } from '../application/workspace.service';
import type { AuthSession } from '../domain/auth-session';
import { RequirePermission } from '../require-permission.decorator';
import { WorkspaceNameDto } from './workspace.dto';

/** Protection against runaway creation, per account; it is not a product limit. */
const CREATIONS_PER_HOUR = 20;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;

type SessionRequest = RequestWithAuthContext & { authSession?: AuthSession };

/** Signed-in people only: API keys and connected AI assistants never create workspaces. */
@Controller('workspaces')
@ApiTags('Auth')
@ApiErrorResponses()
export class WorkspaceController {
  constructor(
    private readonly workspaces: WorkspaceService,
    private readonly users: AuthUserService,
    private readonly sessions: CookieSessionService,
    private readonly limiter: RedisRateLimiter,
  ) {}

  /** Creates a workspace and moves the session into it. */
  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async create(
    @Req() req: SessionRequest,
    @Headers('idempotency-key') creationKey: string | undefined,
    @Body() body: WorkspaceNameDto,
  ) {
    const session = req.authSession;
    if (!session)
      throw new ForbiddenException({
        code: 'SESSION_REQUIRED',
        message: 'A signed-in session is required',
      });
    if (!creationKey || !IDEMPOTENCY_KEY.test(creationKey))
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'Send an Idempotency-Key of 8 to 64 letters, digits, - or _',
      });
    const limit = await this.limiter.check(
      `workspace-create:user:${session.authUserId}`,
      { max: CREATIONS_PER_HOUR, windowMs: 3_600_000 },
    );
    if (!limit.allowed)
      throw new HttpException(
        { code: 'ERROR_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const user = await this.users.findById(session.authUserId);
    if (!user)
      throw new ForbiddenException({
        code: 'SESSION_REQUIRED',
        message: 'A signed-in session is required',
      });
    const workspace = await this.workspaces.create(user, {
      name: body.name,
      creationKey,
    });
    await this.sessions.switchTenant(session, workspace.id);
    return data(workspace);
  }

  /** Renames the workspace the session is in. */
  @Patch('current')
  @RequirePermission('settings.manage')
  async rename(
    @Req() req: RequestWithAuthContext,
    @Body() body: WorkspaceNameDto,
  ) {
    return data(
      await this.workspaces.rename(req.authContext!.activeTenantId, body.name),
    );
  }
}
