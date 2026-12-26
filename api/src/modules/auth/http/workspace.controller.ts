import { AllowedWhileDeleting } from '@/modules/auth/allowed-while-deleting.decorator';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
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
import {
  CreateWorkspaceDto,
  WorkspaceLimitDto,
  WorkspaceNameDto,
} from './workspace.dto';
import { WorkspacePlanService } from '../application/workspace-plan.service';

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
    private readonly plans: WorkspacePlanService,
  ) {}

  /** Creates a workspace and moves the session into it. */
  @AllowedWhileDeleting()
  @Post()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async create(
    @Req() req: SessionRequest,
    @Headers('idempotency-key') creationKey: string | undefined,
    @Body() body: CreateWorkspaceDto,
  ) {
    const session = this.requireSession(req);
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
      billing: body.billing,
      monthlyLimit: body.monthlyLimit,
      currentTenantId: req.authContext?.activeTenantId,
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

  /** Notes used in the billing period: the payer sees its total, a shared workspace only its own. */
  @Get('usage')
  @RequirePermission('billing.view')
  async usage(@Req() req: SessionRequest) {
    const session = this.requireSession(req);
    return data(
      await this.plans.usage(
        req.authContext!.activeTenantId,
        session.authUserId,
      ),
    );
  }

  /** Changes a shared workspace's monthly limit; only for the owner of its payer. */
  @Patch(':id')
  @RequirePermission('settings.manage')
  async setLimit(
    @Req() req: SessionRequest,
    @Param(
      'id',
      new ParseUUIDPipe({
        exceptionFactory: () =>
          new NotFoundException({
            code: 'RESOURCE_NOT_FOUND',
            message: 'Resource not found',
          }),
      }),
    )
    id: string,
    @Body() body: WorkspaceLimitDto,
  ) {
    const session = this.requireSession(req);
    return data(
      await this.plans.setLimit(session.authUserId, id, body.monthlyLimit),
    );
  }

  /** Asks the payer's owner for more notes; one e-mail a day per workspace. */
  @Post('current/limit-request')
  @RequirePermission('nfse.invoices.issue')
  @HttpCode(200)
  async requestMore(@Req() req: SessionRequest) {
    this.requireSession(req);
    return data(await this.plans.requestMore(req.authContext!.activeTenantId));
  }

  private requireSession(req: SessionRequest): AuthSession {
    if (!req.authSession)
      throw new ForbiddenException({
        code: 'SESSION_REQUIRED',
        message: 'A signed-in session is required',
      });
    return req.authSession;
  }
}
