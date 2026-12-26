import { PublicRoute } from '@/modules/auth/application/public-route.decorator';
import { RawResponse } from '@/shared/http/response.interceptor';
import {
  DeferRateLimit,
  HttpApiRateLimitGuard,
} from '@/shared/http/rate-limit.guard';
import {
  Controller,
  Get,
  Inject,
  Logger,
  Post,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import {
  type McpServer,
  type McpRequest,
  type McpResponse,
} from './mcp.server';
import { McpService } from './mcp.service';
import { McpAuthGuard } from './mcp-auth.guard';
import {
  MCP_CONNECTION_REPOSITORY,
  type McpConnectionRepository,
} from './domain/mcp-connection.repository';
import type { AuthContext } from '../auth/auth-context';

/** Most JSON-RPC messages one HTTP request may carry, and how many of them run at the same time. */
export const MCP_MAX_BATCH = 20;
const MCP_BATCH_CONCURRENCY = 4;

/** Runs `task` over `items` with at most `limit` in flight, keeping the order of the results. */
async function mapLimited<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

@ApiTags('MCP')
@Controller('mcp')
@RawResponse()
@PublicRoute()
export class McpController {
  private readonly server: McpServer;
  private readonly logger = new Logger(McpController.name);

  constructor(
    mcpService: McpService,
    @Inject(MCP_CONNECTION_REPOSITORY)
    private readonly connections: McpConnectionRepository,
    @Optional() private readonly limiter?: RedisRateLimiter,
    @Optional() private readonly config?: ConfigService,
  ) {
    this.server = mcpService.getServer();
  }

  @Get()
  get(@Res({ passthrough: true }) res: Response) {
    // Streamable HTTP lets a server refuse the optional SSE stream with 405.
    // Clients then keep using POST only.
    res.status(405).set('Allow', 'POST');
    return {
      error: 'method_not_allowed',
      error_description: 'Use POST with a JSON-RPC message',
    };
  }

  @Post()
  @HttpCode(200)
  @DeferRateLimit()
  @UseGuards(McpAuthGuard, HttpApiRateLimitGuard)
  async post(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const authContext = (req as Request & { authContext: AuthContext })
      .authContext;
    const body = req.body as McpRequest | McpRequest[];
    const requests = Array.isArray(body) ? body : [body];
    if (requests.length > MCP_MAX_BATCH)
      return {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32600,
          message: `Batch too large: at most ${MCP_MAX_BATCH} messages per request`,
        },
      };
    await this.chargeBatch(authContext, requests);
    const results = await mapLimited(requests, MCP_BATCH_CONCURRENCY, (r) =>
      this.server.handleRequest(r, authContext),
    );
    await this.recordUsage(authContext, requests, results);
    const replies = results.filter(
      (result): result is McpResponse => result !== null,
    );
    // Only notifications/responses were sent: accept them with no body.
    if (replies.length === 0) {
      res.status(202);
      return;
    }
    return Array.isArray(body) ? replies : replies[0];
  }

  /**
   * The rate limit guard charges one request per HTTP call. Each further tool call in a batch
   * is charged to the tenant budget too, so a batch costs what the same calls sent one by one would.
   */
  private async chargeBatch(
    auth: AuthContext,
    requests: McpRequest[],
  ): Promise<void> {
    if (!this.limiter || !auth.tenantId) return;
    const calls = requests.filter((r) => r?.method === 'tools/call').length;
    const max = this.config?.get<number>('RATE_LIMIT_TENANT') ?? 600;
    for (let i = 1; i < calls; i++) {
      const result = await this.limiter.check(`tenant:${auth.tenantId}`, {
        max,
        windowMs: 60_000,
      });
      if (!result.allowed)
        throw new HttpException(
          { code: 'ERROR_RATE_LIMIT_EXCEEDED', message: 'Rate limit exceeded' },
          429,
        );
    }
  }

  /** Best-effort: usage numbers must never fail a tool call. */
  private async recordUsage(
    auth: AuthContext,
    requests: McpRequest[],
    results: (McpResponse | null)[],
  ): Promise<void> {
    if (!auth.mcpConnectionId) return;
    let toolCalls = 0;
    let invoicesIssued = 0;
    requests.forEach((request, index) => {
      const result = results[index];
      const failed =
        result?.error !== undefined ||
        (result?.result as { isError?: boolean } | undefined)?.isError === true;
      if (request?.method !== 'tools/call' || failed) return;
      toolCalls += 1;
      const tool: unknown = request.params?.name;
      invoicesIssued += invoicesIssuedBy(
        typeof tool === 'string' ? tool : undefined,
        result,
      );
    });
    try {
      await this.connections.recordUsage(auth.mcpConnectionId, auth.tenantId, {
        toolCalls,
        invoicesIssued,
      });
    } catch (error) {
      this.logger.warn(`Could not record MCP usage: ${String(error)}`);
    }
  }
}

/** Invoices a successful tool call created: 1 for nfse_issue, the newly accepted items for nfse_issue_batch. */
function invoicesIssuedBy(
  tool: string | undefined,
  result: McpResponse | null,
): number {
  // A schedule (SCHEDULE / RECURRING) issues nothing yet: it is not counted as an invoice.
  if (issuedNothing(result)) return 0;
  if (tool === 'nfse_issue') return isScheduleResult(result) ? 0 : 1;
  return tool === 'nfse_issue_batch' ? newlyIssuedInBatch(result) : 0;
}

/** A preview, or the answer of a confirmation that had already run. */
function issuedNothing(result: McpResponse | null): boolean {
  const content = (
    result?.result as { content?: Array<{ text?: string }> } | undefined
  )?.content;
  try {
    const parsed = JSON.parse(content?.[0]?.text ?? '{}') as {
      status?: string;
      confirmation_replayed?: boolean;
    };
    return parsed.status === 'preview' || parsed.confirmation_replayed === true;
  } catch {
    return false;
  }
}

/** nfse_issue answers with a schedule (not an invoice) for SCHEDULE and RECURRING. */
function isScheduleResult(result: McpResponse | null): boolean {
  const content = (
    result?.result as { content?: Array<{ text?: string }> } | undefined
  )?.content;
  try {
    const parsed = JSON.parse(content?.[0]?.text ?? '{}') as {
      schedule_id?: string;
    };
    return typeof parsed.schedule_id === 'string';
  } catch {
    return false;
  }
}

/** Accepted items of an nfse_issue_batch result, excluding replays of earlier calls. */
function newlyIssuedInBatch(result: McpResponse | null): number {
  const content = (
    result?.result as { content?: Array<{ text?: string }> } | undefined
  )?.content;
  try {
    const parsed = JSON.parse(content?.[0]?.text ?? '{}') as {
      results?: Array<{ status?: string; replayed?: boolean }>;
    };
    return (parsed.results ?? []).filter(
      (item) => item.status === 'accepted' && !item.replayed,
    ).length;
  } catch {
    return 0;
  }
}
