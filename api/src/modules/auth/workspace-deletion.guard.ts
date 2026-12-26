import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TenantOrmEntity } from '@/infra/persistence/typeorm/entities/tenant.orm-entity';
import { ALLOWED_WHILE_DELETING_KEY } from './allowed-while-deleting.decorator';
import type { RequestWithAuthContext } from './auth-context';
import { PUBLIC_ROUTE_KEY } from './application/public-route.decorator';
import { SESSION_ROUTE_KEY } from './application/session-route.decorator';
import { PLATFORM_ADMIN_ONLY } from './platform-admin-only.decorator';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** A workspace waiting to be erased can be read and downloaded from, never written to. */
@Injectable()
export class WorkspaceDeletionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<RequestWithAuthContext & { method: string }>();
    const tenantId = request.authContext?.activeTenantId;
    if (!tenantId || READS.has(request.method)) return true;
    const targets = [context.getHandler(), context.getClass()];
    if (
      this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE_KEY, targets) ||
      // About the session itself: signing out and switching workspace.
      this.reflector.getAllAndOverride<boolean>(SESSION_ROUTE_KEY, targets) ||
      // The administration of the instance writes on other workspaces.
      this.reflector.getAllAndOverride<boolean>(PLATFORM_ADMIN_ONLY, targets) ||
      this.reflector.getAllAndOverride<boolean>(
        ALLOWED_WHILE_DELETING_KEY,
        targets,
      )
    )
      return true;
    const workspace = await runWithTenant(tenantId, () =>
      this.dataSource.getRepository(TenantOrmEntity).findOne({
        select: { id: true, deletionScheduledAt: true },
        where: { id: tenantId },
      }),
    );
    if (workspace?.deletionScheduledAt)
      throw new ConflictException({
        code: 'WORKSPACE_PENDING_DELETION',
        message:
          'This workspace is waiting to be deleted and is read-only until then',
      });
    return true;
  }
}
