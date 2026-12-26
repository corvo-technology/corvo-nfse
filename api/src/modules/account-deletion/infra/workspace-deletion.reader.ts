import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  runWithTenant,
  runWithoutDatabaseScope,
} from '@/infra/persistence/typeorm/tenant-context.storage';

/** Whether a workspace is waiting to be erased, for work that is about to start on its own. */
@Injectable()
export class WorkspaceDeletionReader {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async isPending(tenantId: string): Promise<boolean> {
    // Its own scope: the caller may be inside another workspace.
    const rows = await runWithoutDatabaseScope(() =>
      runWithTenant(tenantId, () =>
        this.dataSource.query<unknown[]>(
          `SELECT 1 FROM ${this.dataSource.driver.escape(
            (this.dataSource.options as { schema?: string }).schema ?? 'corvo',
          )}.tenants WHERE id = $1 AND deletion_scheduled_at IS NOT NULL`,
          [tenantId],
        ),
      ),
    );
    return rows.length > 0;
  }
}
