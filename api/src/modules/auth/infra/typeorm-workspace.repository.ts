import { Injectable } from '@nestjs/common';
import { In, IsNull, Not } from 'typeorm';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TenantOrmEntity } from '@/infra/persistence/typeorm/entities/tenant.orm-entity';
import { TenantBillingOrmEntity } from '@/infra/persistence/typeorm/entities/tenant-billing.orm-entity';
import { TenantMembershipOrmEntity } from '@/infra/persistence/typeorm/entities/tenant-membership.orm-entity';
import { PlanOrmEntity } from '@/modules/plans/infra/plan.orm-entity';
import { CreditTransactionOrmEntity } from '@/modules/credits/infra/credit-transaction.orm-entity';
import {
  ownedWorkspaceSql,
  workspaceOwnerId,
} from '../domain/workspace-owner';
import { hashedEmailKey } from '../domain/email-key';
import { WELCOME_FREE_NOTES } from '../domain/welcome-notes';
import { FreeNoteClaimOrmEntity } from './free-note-claim.orm-entity';
import {
  IWorkspaceRepository,
  type NewWorkspace,
  type OwnedPlan,
  type WorkspacePayer,
} from '../domain/workspace.repository';

@Injectable()
export class TypeOrmWorkspaceRepository extends IWorkspaceRepository {
  constructor(
    private readonly db: TypeOrmRepositoryHelper,
    private readonly transactions: TypeOrmTransactionContext,
  ) {
    super();
  }

  async lockUser(userId: string): Promise<void> {
    const manager = this.transactions.getManager();
    if (!manager) throw new Error('Workspace bootstrap requires a transaction');
    await manager.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [userId],
    );
  }

  async memberships(
    userId: string,
  ): Promise<Array<{ isActive: boolean; tenantId: string }>> {
    return this.db.repository(TenantMembershipOrmEntity).find({
      select: { isActive: true, tenantId: true },
      where: { authUserId: userId },
    });
  }

  async freePlanId(): Promise<string> {
    const plan = await this.db
      .repository(PlanOrmEntity)
      .findOneByOrFail({ slug: 'free' });
    return plan.id;
  }

  async selfHostedPlanId(): Promise<string> {
    const plan = await this.db
      .repository(PlanOrmEntity)
      .findOneByOrFail({ slug: 'self-hosted' });
    return plan.id;
  }

  async claimWelcomeNotes(
    emailKey: string,
    tenantId: string,
  ): Promise<boolean> {
    const claims = this.db.repository(FreeNoteClaimOrmEntity);
    // A deleted workspace or account leaves only the hash of the address behind.
    if (await claims.existsBy({ emailKey: hashedEmailKey(emailKey) }))
      return false;
    const result = await claims
      .createQueryBuilder()
      .insert()
      .values({ emailKey, tenantId })
      .orIgnore()
      .returning('email_key')
      .execute();
    return (result.raw as unknown[]).length > 0;
  }

  async findByCreationKey(
    ownerUserId: string,
    creationKey: string,
  ): Promise<{ id: string; name: string | null } | null> {
    return this.db.repository(TenantOrmEntity).findOne({
      select: { id: true, name: true },
      where: { ownerUserId, creationKey },
    });
  }

  async ownerOf(tenantId: string): Promise<string> {
    const tenant = await this.db.repository(TenantOrmEntity).findOneOrFail({
      select: { id: true, ownerUserId: true },
      where: { id: tenantId },
    });
    return workspaceOwnerId(tenant);
  }

  async findShared(
    payerId: string,
    externalId: string,
  ): Promise<{ id: string } | null> {
    return this.db.repository(TenantOrmEntity).findOne({
      select: { id: true },
      where: { billingTenantId: payerId, externalId },
    });
  }

  async ownedPlans(ownerUserId: string): Promise<OwnedPlan[]> {
    const tenants = await this.db
      .repository(TenantOrmEntity)
      .createQueryBuilder('tenant')
      .innerJoin(
        TenantMembershipOrmEntity,
        'membership',
        'membership.tenantId = tenant.id AND membership.authUserId = :ownerUserId AND membership.isActive',
      )
      .innerJoin(PlanOrmEntity, 'plan', 'plan.id = tenant.planId')
      .leftJoin(
        TenantBillingOrmEntity,
        'billing',
        'billing.tenantId = tenant.id',
      )
      .select('tenant.id', 'tenantId')
      .addSelect('plan.slug', 'planSlug')
      .addSelect('plan.name', 'planName')
      .addSelect('billing.stripeStatus', 'status')
      .addSelect('billing.paidUntil', 'paidUntil')
      .where(
        ownedWorkspaceSql(
          'tenant',
          { id: 'id', owner: 'ownerUserId' },
          ':ownerUserId',
        ),
        { ownerUserId },
      )
      .getRawMany<OwnedPlan>();
    return tenants;
  }

  async lockPayer(tenantId: string): Promise<WorkspacePayer> {
    const tenants = this.db.repository(TenantOrmEntity);
    const current = await tenants.findOneOrFail({
      select: { id: true, billingTenantId: true },
      where: { id: tenantId },
    });
    const payer = await tenants
      .createQueryBuilder('tenant')
      .where('tenant.id = :id', {
        id: current.billingTenantId ?? current.id,
      })
      .setLock('pessimistic_read')
      .getOneOrFail();
    return {
      tenantId: payer.id,
      deletionScheduledAt: payer.deletionScheduledAt ?? null,
    };
  }

  async payersOf(tenantIds: string[]): Promise<Map<string, string>> {
    if (tenantIds.length === 0) return new Map();
    const rows = await this.db.repository(TenantOrmEntity).find({
      select: { id: true, billingTenantId: true },
      where: { id: In(tenantIds), billingTenantId: Not(IsNull()) },
    });
    return new Map(rows.map((row) => [row.id, row.billingTenantId!]));
  }

  async rename(tenantId: string, name: string): Promise<void> {
    await runWithTenant(tenantId, async () => {
      await this.db
        .repository(TenantOrmEntity)
        .update({ id: tenantId }, { name });
    });
  }

  async create(workspace: NewWorkspace): Promise<void> {
    await this.db.repository(TenantOrmEntity).insert({
      id: workspace.tenantId,
      planId: workspace.planId,
      ownerUserId: workspace.ownerUserId,
      name: workspace.name ?? null,
      creationKey: workspace.creationKey ?? null,
      billingTenantId: workspace.billingTenantId ?? null,
      monthlyNoteLimit: workspace.monthlyNoteLimit ?? null,
      externalId: workspace.externalId ?? null,
    });
    await this.db.repository(TenantBillingOrmEntity).insert({
      tenantId: workspace.tenantId,
      billingEmail: workspace.billingEmail,
      currentPeriodStart: workspace.currentPeriodStart,
      currentPeriodEnd: workspace.currentPeriodEnd,
    });
    await this.db.repository(TenantMembershipOrmEntity).insert({
      tenantId: workspace.tenantId,
      authUserId: workspace.authUserId,
      role: workspace.role,
      permissions: workspace.permissions,
      isActive: true,
    });
    if (workspace.grantWelcomeNotes)
      await this.db.repository(CreditTransactionOrmEntity).insert({
        tenantId: workspace.tenantId,
        amount: WELCOME_FREE_NOTES,
        type: 'bonus',
        source: 'bonus',
        description: 'Notas grátis de boas-vindas',
        isReservation: false,
        createdAt: new Date(),
      });
  }
}
