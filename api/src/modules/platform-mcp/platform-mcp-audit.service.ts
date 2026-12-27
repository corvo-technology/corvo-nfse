import { Injectable } from '@nestjs/common';
import { PlatformAdminAuditRepository } from '@/modules/platform-admin/infra/platform-admin-audit.repository';

export interface PlatformMcpCaller {
  authUserId: string;
  email: string;
  ipHash: string | null;
  connectionId: string;
}

export interface PlatformMcpCallRecord {
  tool: string;
  /** Writes leave `started` before running and `finished` after. */
  stage: 'read' | 'preview' | 'started' | 'finished' | 'refused';
  success: boolean;
  errorCode?: string;
  targetUserId?: string;
}

/** Every tool call of the admin MCP. The payload has no text and no personal data. */
@Injectable()
export class PlatformMcpAuditService {
  constructor(private readonly audit: PlatformAdminAuditRepository) {}

  async toolCall(
    caller: PlatformMcpCaller,
    call: PlatformMcpCallRecord,
  ): Promise<void> {
    await this.audit.insert({
      actorUserId: caller.authUserId,
      actorEmail: caller.email,
      action: 'mcp.tool_call',
      targetUserId: call.targetUserId ?? null,
      success: call.success,
      ipHash: caller.ipHash,
      payload: {
        origin: 'mcp',
        connectionId: caller.connectionId,
        tool: call.tool,
        stage: call.stage,
        ...(call.errorCode ? { errorCode: call.errorCode } : {}),
      },
    });
  }
}
