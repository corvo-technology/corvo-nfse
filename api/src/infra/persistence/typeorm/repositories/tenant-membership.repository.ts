import { runWithAuthUser } from '@/infra/persistence/typeorm/tenant-context.storage';
import { runWithTenant } from '@/infra/persistence/typeorm/tenant-context.storage';
import { runWithoutDatabaseScope } from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { persistTenantEntity } from '@/infra/persistence/typeorm/tenant-scope';
import { CursorPage, CursorQuery } from '@/shared/http/pagination';
import { queryCursorPage } from '@/shared/http/keyset-pagination';
import { Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { TenantOrmEntity } from '../entities/tenant.orm-entity';
import { TenantMembershipOrmEntity } from '../entities/tenant-membership.orm-entity';
import {
  ITenantMembershipRepository,
  TenantMembershipWithEstablishmentName,
} from '@/modules/auth/domain/tenant-membership.repository';
import { TenantMembership } from '@/modules/auth/domain/tenant-membership';
import { workspaceOwnerId } from '@/modules/auth/domain/workspace-owner';
import { TypeOrmRepositoryHelper } from '../typeorm-repository.helper';

@Injectable()
export class TypeOrmTenantMembershipRepository implements ITenantMembershipRepository {
  async listPage(
    tenantId: string,
    options: CursorQuery,
  ): Promise<CursorPage<TenantMembership>> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return queryCursorPage(
        this.db
          .repository(TenantMembershipOrmEntity)
          .createQueryBuilder('membership')
          .where('membership.tenant_id = :tenantId', { tenantId }),
        options,
        ['memberships', tenantId],
        (entity) => this.toDomain(entity),
      );
    });
  }

  constructor(private readonly db: TypeOrmRepositoryHelper) {}

  private toDomain(entity: TenantMembershipOrmEntity): TenantMembership {
    return {
      id: entity.id,
      authUserId: entity.authUserId,
      tenantId: entity.tenantId,
      role: entity.role as TenantMembership['role'],
      permissions: entity.permissions as TenantMembership['permissions'],
      isActive: entity.isActive,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }

  async findByIdAndTenantId(
    id: string,
    tenantId: string,
  ): Promise<TenantMembership | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entity = await this.db
        .repository(TenantMembershipOrmEntity)
        .findOne({ where: { id, tenantId } });
      return entity ? this.toDomain(entity) : null;
    });
  }

  async findByAuthUserAndTenant(
    authUserId: string,
    tenantId: string,
  ): Promise<TenantMembership | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entity = await this.db
        .repository(TenantMembershipOrmEntity)
        .findOne({ where: { authUserId, tenantId } });
      return entity ? this.toDomain(entity) : null;
    });
  }

  async listActiveByAuthUser(authUserId: string): Promise<TenantMembership[]> {
    return runWithAuthUser(authUserId, async () => {
      const entities = await this.db
        .repository(TenantMembershipOrmEntity)
        .find({ where: { authUserId, isActive: true } });
      return entities.map((entity) => this.toDomain(entity));
    });
  }

  async listActiveByAuthUserAndProduct(
    authUserId: string,
    _productKey: string,
  ): Promise<TenantMembership[]> {
    return runWithAuthUser(authUserId, async () => {
      const entities = await this.db
        .repository(TenantMembershipOrmEntity)
        .find({ where: { authUserId, isActive: true } });
      return entities.map((entity) => this.toDomain(entity));
    });
  }

  async listActiveWithEstablishmentByAuthUserAndProduct(
    authUserId: string,
    _productKey: string,
  ): Promise<TenantMembershipWithEstablishmentName[]> {
    // No tenant in scope: the account reads its own memberships and the names of those workspaces.
    return runWithoutDatabaseScope(() =>
      runWithAuthUser(authUserId, async () => {
        const entities = await this.db
          .repository(TenantMembershipOrmEntity)
          .find({
            where: { authUserId, isActive: true },
            order: { createdAt: 'ASC', id: 'ASC' },
          });
        if (entities.length === 0) return [];
        const tenants = await this.db.repository(TenantOrmEntity).find({
          select: { id: true, name: true },
          where: { id: In(entities.map((e) => e.tenantId)) },
        });
        const names = new Map(tenants.map((t) => [t.id, t.name]));
        return entities.map((e) => ({
          ...this.toDomain(e),
          establishmentName: names.get(e.tenantId) ?? '',
        }));
      }),
    );
  }

  async lockMembers(tenantId: string): Promise<void> {
    await this.db
      .repository(TenantMembershipOrmEntity)
      .query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `members:${tenantId}`,
      ]);
  }

  async workspaceName(tenantId: string): Promise<string | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const tenant = await this.db.repository(TenantOrmEntity).findOne({
        select: { id: true, name: true },
        where: { id: tenantId },
      });
      return tenant?.name ?? null;
    });
  }

  async ownerUserId(tenantId: string): Promise<string | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const tenant = await this.db.repository(TenantOrmEntity).findOne({
        select: { id: true, ownerUserId: true },
        where: { id: tenantId },
      });
      return tenant ? workspaceOwnerId(tenant) : null;
    });
  }

  async findByAuthUserTenantAndProduct(
    authUserId: string,
    tenantId: string,
    _productKey: string,
  ): Promise<TenantMembership | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entity = await this.db
        .repository(TenantMembershipOrmEntity)
        .findOne({ where: { authUserId, tenantId } });
      return entity ? this.toDomain(entity) : null;
    });
  }

  async listActiveByTenant(tenantId: string): Promise<TenantMembership[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entities = await this.db
        .repository(TenantMembershipOrmEntity)
        .find({ where: { tenantId, isActive: true } });
      return entities.map((entity) => this.toDomain(entity));
    });
  }

  async listByTenant(tenantId: string): Promise<TenantMembership[]> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const entities = await this.db
        .repository(TenantMembershipOrmEntity)
        .find({ where: { tenantId } });
      return entities.map((entity) => this.toDomain(entity));
    });
  }

  async save(
    membership: TenantMembership,
    tenantId: string,
  ): Promise<TenantMembership> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const repo = this.db.repository(TenantMembershipOrmEntity);
      const entity = repo.create({
        id: membership.id,
        authUserId: membership.authUserId,
        tenantId: membership.tenantId,
        role: membership.role,
        permissions: membership.permissions,
        isActive: membership.isActive,
      });
      const saved = await persistTenantEntity(repo, entity, tenantId, [
        'authUserId',
      ]);
      return this.toDomain(saved);
    });
  }

  async update(
    membership: TenantMembership,
    tenantId: string,
  ): Promise<TenantMembership> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.save(membership, tenantId);
    });
  }
}
