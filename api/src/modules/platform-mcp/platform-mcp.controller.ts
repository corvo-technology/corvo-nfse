import {
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import type { OtpConfig } from '@/infra/config/configuration';
import { PlatformAdminPolicy } from '@/modules/auth/application/platform-admin.policy';
import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import type { McpRequest, McpResponse } from '@/modules/mcp/mcp.server';
import { hashIp } from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import { resolveClientIp } from '@/shared/http/client-ip';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import { RawResponse } from '@/shared/http/response.interceptor';
import {
  PlatformMcpAuditService,
  type PlatformMcpCaller,
} from './platform-mcp-audit.service';
import {
  PlatformMcpAuthGuard,
  type RequestWithPlatformMcp,
} from './platform-mcp-auth.guard';
import { MAX_BATCH, RATE_LIMIT_PER_MINUTE } from './platform-mcp.constants';
import { PlatformMcpStore } from './platform-mcp.store';
import {
  PlatformMcpToolsService,
  type PlatformMcpContext,
} from './platform-mcp.tools';

const rpcError = (
  id: McpResponse['id'],
  code: number,
  message: string,
): McpResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

/** The administrative MCP server: `POST /v1/platform-mcp`. */
@PublicRoute()
@ApiExcludeController()
@Controller('platform-mcp')
@RawResponse()
export class PlatformMcpController {
  private readonly logger = new Logger(PlatformMcpController.name);

  constructor(
    private readonly tools: PlatformMcpToolsService,
    private readonly policy: PlatformAdminPolicy,
    private readonly audit: PlatformMcpAuditService,
    private readonly store: PlatformMcpStore,
    private readonly limiter: RedisRateLimiter,
    private readonly config: ConfigService,
  ) {}

  @Get()
  get(@Res({ passthrough: true }) res: Response) {
    res.status(405).set('Allow', 'POST');
    return {
      error: 'method_not_allowed',
      error_description: 'Use POST with a JSON-RPC message',
    };
  }

  @Post()
  @HttpCode(200)
  @UseGuards(PlatformMcpAuthGuard)
  async post(
    @Req() req: RequestWithPlatformMcp,
    @Res({ passthrough: true }) res: Response,
  ) {
    const connection = req.platformMcpConnection!;
    const body = req.body as McpRequest | McpRequest[];
    const messages = Array.isArray(body) ? body : [body];
    if (messages.length > MAX_BATCH)
      return rpcError(
        null,
        -32600,
        `Batch too large: at most ${MAX_BATCH} messages per request`,
      );

    const { isAdmin, email } = await this.policy.resolve(connection.authUserId);
    const caller: PlatformMcpCaller = {
      authUserId: connection.authUserId,
      email: email ?? 'unknown',
      ipHash: hashIp(
        resolveClientIp(req),
        this.config.getOrThrow<OtpConfig>('otp').hmacSecret,
      ),
      connectionId: connection.id,
    };
    if (!isAdmin) {
      for (const message of messages)
        if (message?.method === 'tools/call')
          await this.refused(caller, message, 'RESOURCE_NOT_FOUND');
      throw new NotFoundException({
        code: 'RESOURCE_NOT_FOUND',
        message: 'Resource not found',
      });
    }

    const context = toContext(caller, connection.scopes);
    const replies: McpResponse[] = [];
    // One at a time: a batch must not run a write beside its preview.
    for (const message of messages) {
      const reply = await this.handle(message, caller, context);
      if (reply) replies.push(reply);
    }
    await this.store.touch(connection.id);
    if (replies.length === 0) {
      res.status(202);
      return;
    }
    return Array.isArray(body) ? replies : replies[0];
  }

  private async handle(
    message: McpRequest,
    caller: PlatformMcpCaller,
    context: PlatformMcpContext,
  ): Promise<McpResponse | null> {
    const isCall = message?.method === 'tools/call';
    const id = message?.id ?? null;
    const { allowed } = await this.limiter.check(
      `platform-mcp:${caller.connectionId}`,
      { max: RATE_LIMIT_PER_MINUTE, windowMs: 60_000 },
    );
    if (!allowed) {
      if (isCall) await this.refused(caller, message, 'RATE_LIMITED');
      return id === null
        ? null
        : rpcError(id, -32000, 'Rate limit exceeded. Wait a minute.');
    }
    // A notification is never executed, so there is no call to record.
    if (isCall && id !== null) {
      const name: unknown = message.params?.name;
      if (typeof name !== 'string') {
        await this.refused(caller, message, 'INVALID_REQUEST');
        return rpcError(id, -32602, 'Invalid params');
      }
      if (!this.tools.has(name))
        await this.refused(caller, message, 'TOOL_NOT_FOUND');
    }
    const reply = await this.tools.server.handleRequest(message, context);
    // The server's own catch-all echoes the error text: drop it.
    if (reply?.error?.code === -32603)
      return rpcError(id, -32603, 'Internal error');
    return reply;
  }

  /** Only names of real tools are recorded: the name comes from the caller. */
  private async refused(
    caller: PlatformMcpCaller,
    message: McpRequest,
    errorCode: string,
  ): Promise<void> {
    const name: unknown = message.params?.name;
    const tool =
      typeof name === 'string' && this.tools.has(name) ? name : 'unknown';
    try {
      await this.audit.toolCall(caller, {
        tool,
        stage: 'refused',
        success: false,
        errorCode,
      });
    } catch (error: unknown) {
      this.logger.error({
        event: 'platform_mcp_audit_failed',
        tool,
        err: error,
      });
    }
  }
}

function toContext(
  caller: PlatformMcpCaller,
  scopes: string[],
): PlatformMcpContext {
  return {
    authUserId: caller.authUserId,
    userId: caller.authUserId,
    productKey: 'corvo',
    tenantId: '',
    activeTenantId: '',
    role: 'admin',
    contextType: 'platform',
    platformRole: null,
    platformPermissions: [],
    permissions: scopes,
    isPlatformAdmin: true,
    clientId: 'corvo-platform-mcp',
    mcpConnectionId: caller.connectionId,
    ipHash: caller.ipHash,
  };
}
