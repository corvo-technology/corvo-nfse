import { Module } from '@nestjs/common';
import { BillingCoreModule } from '@/modules/billing/billing-core.module';
import { EmailModule } from '@/modules/email/email.module';
import { DeletionBilling } from './application/deletion-billing';
import { DeletionNotifier } from './application/deletion-notifier';
import { WorkspaceMarker } from './application/workspace-marker';
import { DeletionStore } from './infra/deletion.store';

/** What the API (requests) and the worker (daily job) share. */
@Module({
  imports: [BillingCoreModule, EmailModule],
  providers: [
    DeletionStore,
    DeletionBilling,
    DeletionNotifier,
    WorkspaceMarker,
  ],
  exports: [DeletionStore, DeletionBilling, DeletionNotifier, WorkspaceMarker],
})
export class AccountDeletionCoreModule {}
