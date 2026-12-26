import { AllowedWhileDeleting } from '@/modules/auth/allowed-while-deleting.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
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
import { assertWorkspaceCreationRate } from '../application/workspace-creation-limit';
import type { AuthSession } from '../domain/auth-session';
import { RequirePermission } from '../require-permission.decorator';
import { WorkspaceNameDto } from './workspace.dto';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;

type SessionRequest = RequestWithAuthContext & { authSession?: AuthSession };

/**
 * Signed-in people only: API keys never create workspaces. Connected AI assistants do not call
 * these routes; their tools use the same services, with their own scope and confirmation.
 */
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
  @AllowedWhileDeleting()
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
    await assertWorkspaceCreationRate(this.limiter, session.authUserId);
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
