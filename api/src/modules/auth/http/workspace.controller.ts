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
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiKeyWorkspaceRoute } from '../api-key-endpoint.decorator';
import { WorkspaceApiService } from '../application/workspace-api.service';
import { data } from '@/shared/http/response';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import type { RequestWithAuthContext } from '../auth-context';
import { AuthUserService } from '../application/auth-user.service';
import { CookieSessionService } from '../application/cookie-session.service';
import { WorkspaceService } from '../application/workspace.service';
import {
  assertApiWorkspaceCreationRate,
  assertWorkspaceCreationRate,
} from '../application/workspace-creation-limit';
import type { AuthSession } from '../domain/auth-session';
import { RequirePermission } from '../require-permission.decorator';
import {
  CreateWorkspaceDto,
  ListWorkspacesQuery,
  UpdateWorkspaceDto,
  WorkspaceNameDto,
} from './workspace.dto';
import { WorkspacePlanService } from '../application/workspace-plan.service';

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;

type SessionRequest = RequestWithAuthContext & {
  authSession?: AuthSession;
  validatedApiKeyId?: string;
};

const workspaceId = new ParseUUIDPipe({
  exceptionFactory: () =>
    new NotFoundException({
      code: 'WORKSPACE_NOT_FOUND',
      message: 'Workspace not found',
    }),
});

/**
 * Served to two callers: the dashboard (a session) and integrations (an API key, through
 * `WorkspaceApiService`). Connected AI assistants do not call these routes; their tools use the
 * same services, with their own scope and confirmation.
 */
@Controller('workspaces')
@ApiTags('Auth')
export class WorkspaceController {
  constructor(
    private readonly workspaces: WorkspaceService,
    private readonly users: AuthUserService,
    private readonly sessions: CookieSessionService,
    private readonly limiter: RedisRateLimiter,
    private readonly plans: WorkspacePlanService,
    private readonly api: WorkspaceApiService,
  ) {}

  /**
   * From the dashboard: creates a workspace and moves the session into it. With an API key: creates
   * a workspace that uses the key's plan.
   */
  @AllowedWhileDeleting()
  @Post()
  @ApiKeyWorkspaceRoute()
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({ summary: 'Create a workspace that uses your plan' })
  async create(
    @Req() req: SessionRequest,
    @Headers('idempotency-key') creationKey: string | undefined,
    @Body() body: CreateWorkspaceDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const keyTenantId = req.authContext?.apiKeyTenantId;
    if (keyTenantId) {
      if (body.billing !== undefined)
        throw new BadRequestException({
          code: 'UNKNOWN_FIELD',
          message: 'property billing should not exist',
        });
      if (creationKey !== undefined && creationKey.length > 255)
        throw new BadRequestException({
          code: 'VALIDATION',
          message: 'Idempotency-Key must have at most 255 characters',
        });
      await assertApiWorkspaceCreationRate(
        this.limiter,
        req.validatedApiKeyId!,
      );
      const { workspace, created } = await this.api.create(keyTenantId, {
        name: body.name,
        externalId: body.externalId,
        monthlyLimit: body.monthlyLimit,
        idempotencyKey: creationKey || undefined,
      });
      res.status(created ? 201 : 200);
      return data(workspace);
    }
    const session = this.requireSession(req);
    this.refuseApiFields(body.externalId);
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

  @Get()
  @ApiKeyWorkspaceRoute()
  @ApiOperation({ summary: 'List the workspaces that use your plan' })
  async list(
    @Req() req: RequestWithAuthContext,
    @Query() query: ListWorkspacesQuery,
  ) {
    return this.api.list(this.requireKey(req), query);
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
  @ApiKeyWorkspaceRoute()
  @RequirePermission('billing.view')
  @ApiOperation({ summary: 'Notes used by your plan and by each workspace' })
  async usage(@Req() req: SessionRequest) {
    const keyTenantId = req.authContext?.apiKeyTenantId;
    if (keyTenantId) return data(await this.api.usage(keyTenantId));
    const session = this.requireSession(req);
    return data(
      await this.plans.usage(
        req.authContext!.activeTenantId,
        session.authUserId,
      ),
    );
  }

  @Get(':id')
  @ApiKeyWorkspaceRoute()
  @ApiOperation({ summary: 'Get a workspace' })
  async get(
    @Req() req: RequestWithAuthContext,
    @Param('id', workspaceId) id: string,
  ) {
    return data(await this.api.get(this.requireKey(req), id));
  }

  /**
   * From the dashboard: changes a shared workspace's monthly limit, only for the owner of its
   * payer. With an API key of the payer: its name, limit and externalId.
   */
  @Patch(':id')
  @ApiKeyWorkspaceRoute()
  @RequirePermission('settings.manage')
  @ApiOperation({ summary: 'Change a workspace' })
  async update(
    @Req() req: SessionRequest,
    @Param('id', workspaceId) id: string,
    @Body() body: UpdateWorkspaceDto,
  ) {
    const keyTenantId = req.authContext?.apiKeyTenantId;
    if (keyTenantId)
      return data(
        await this.api.update(keyTenantId, id, {
          name: body.name,
          monthlyLimit: body.monthlyLimit,
          externalId: body.externalId,
        }),
      );
    const session = this.requireSession(req);
    this.refuseApiFields(body.name ?? body.externalId);
    if (body.monthlyLimit === undefined)
      throw new BadRequestException({
        code: 'VALIDATION',
        message: 'monthlyLimit is required',
      });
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

  /** Fields the dashboard does not send. */
  private refuseApiFields(value: string | undefined): void {
    if (value !== undefined)
      throw new BadRequestException({
        code: 'UNKNOWN_FIELD',
        message: 'name and externalId are only accepted with an API key',
      });
  }

  private requireKey(req: RequestWithAuthContext): string {
    const keyTenantId = req.authContext?.apiKeyTenantId;
    if (!keyTenantId)
      throw new ForbiddenException({
        code: 'API_KEY_REQUIRED',
        message: 'This route is used with an API key',
      });
    return keyTenantId;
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
