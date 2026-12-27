import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Req,
} from '@nestjs/common';
import { PlatformAdminAuditRepository } from '@/modules/platform-admin/infra/platform-admin-audit.repository';
import type { PlatformMcpConnectionRow } from '@/modules/platform-admin/platform-admin.contract';
import {
  PlatformAdminRoute,
  type RequestWithPlatformAdmin,
} from '@/modules/platform-admin/platform-admin.guard';
import { data, type DataEnvelope } from '@/shared/http/response';
import { PlatformMcpStore } from './platform-mcp.store';

const notFound = () =>
  new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: 'Resource not found',
  });
const idPipe = new ParseUUIDPipe({ exceptionFactory: notFound });

/** Connections of the admin MCP, for the platform admin screen. Cookie session only. */
@PlatformAdminRoute()
@Controller('platform/mcp-connections')
export class PlatformMcpConnectionsController {
  constructor(
    private readonly store: PlatformMcpStore,
    private readonly audit: PlatformAdminAuditRepository,
  ) {}

  @Get()
  async list(): Promise<DataEnvelope<PlatformMcpConnectionRow[]>> {
    const now = Date.now();
    return data(
      (await this.store.listConnections(100)).map((c) => ({
        id: c.id,
        clientName: c.clientName,
        scopes: c.scopes,
        createdAt: c.createdAt.toISOString(),
        expiresAt: c.expiresAt.toISOString(),
        lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
        status: c.revokedAt
          ? 'revoked'
          : c.expiresAt.getTime() <= now
            ? 'expired'
            : 'active',
      })),
    );
  }

  /** Revoking comes first: a failing audit must not keep a connection alive. */
  @Delete(':id')
  @HttpCode(204)
  async revoke(
    @Req() req: RequestWithPlatformAdmin,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    if (!(await this.store.revokeConnection(id, 'owner'))) throw notFound();
    const actor = req.platformAdmin!;
    await this.audit.insert({
      actorUserId: actor.authUserId,
      actorEmail: actor.email,
      action: 'mcp.connection_revoked',
      success: true,
      ipHash: actor.ipHash,
      payload: { origin: 'mcp', connectionId: id },
    });
  }
}
