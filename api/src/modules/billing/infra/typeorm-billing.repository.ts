import type { DocumentRef } from '@/modules/fiscal-core/domain/document-type';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import {
  runAsSharedPlanPayer,
  runWithTenant,
} from '@/infra/persistence/typeorm/tenant-context.storage';
import { requireTenantId } from '@/infra/persistence/typeorm/tenant-scope';
import { persistTenantEntity } from '@/infra/persistence/typeorm/tenant-scope';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { TypeOrmTransactionContext } from '@/infra/persistence/typeorm/typeorm-transaction-context';
import { TenantOrmEntity } from '@/infra/persistence/typeorm/entities/tenant.orm-entity';
import { TenantBillingOrmEntity } from '@/infra/persistence/typeorm/entities/tenant-billing.orm-entity';
import { WebhookEventOrmEntity } from '@/infra/persistence/typeorm/entities/webhook-event.orm-entity';
import { PlanOrmEntity } from '@/modules/plans/infra/plan.orm-entity';
import { CreditTransactionOrmEntity } from '@/modules/credits/infra/credit-transaction.orm-entity';
import type { NoteBucket } from '@/modules/credits/domain/credit-transaction';
import { PRODUCT_NOTES_PER_AVULSO } from '@/modules/credits/domain/avulso';
import { BillingUsagePeriod } from './billing.orm-entity';
import {
  BillingRepository,
  type BillingState,
  type CurrentBilling,
  type NoteCount,
  type PayerReservation,
  SHARED_PERIOD_SLUG,
} from '../domain/billing.repository';
import type { BillingPeriodState } from '../domain/billing-period';
import { calendarPeriod, rollPeriod } from '../domain/billing-policy';
/** Marks the payer's row for another workspace's note: the statement must tell it apart. */
export const PAYER_DEBIT_DESCRIPTION =
  'Nota de um workspace que usa este plano';

function nextMonth(date: Date): Date {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 1);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

@Injectable()
export class TypeOrmBillingRepository extends BillingRepository {
  constructor(
    private readonly database: DataSource,
    private readonly context: TypeOrmTransactionContext,
  ) {
    super();
  }
  private get manager() {
    return this.context.getManager() ?? this.database.manager;
  }
  async lockedProviderEvent<T>(
    eventId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const existing = this.context.getManager();
    if (existing) {
      await existing.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`stripe:${eventId}`],
      );
      return work();
    }
    return this.context.runTransaction(
      (body) =>
        this.database.transaction(async (manager) => {
          await manager.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [`stripe:${eventId}`],
          );
          return body(manager);
        }),
      work,
    );
  }
  async locked<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const existing = this.context.getManager();
      if (existing) {
        await existing.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`fiscal:${tenantId}`],
        );
        return work();
      }
      return this.context.runTransaction(
        (body) =>
          this.database.transaction(async (manager) => {
            await manager.query(
              'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
              [`fiscal:${tenantId}`],
            );
            return body(manager);
          }),
        work,
      );
    });
  }
  payerOf(tenantId: string): Promise<string | null> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const tenant = await this.manager.findOne(TenantOrmEntity, {
        select: { id: true, billingTenantId: true },
        where: { id: tenantId },
      });
      return tenant?.billingTenantId ?? null;
    });
  }
  asPayer<T>(
    tenantId: string,
    work: (payerTenantId: string) => Promise<T>,
  ): Promise<T> {
    return this.locked(tenantId, async () => {
      const manager = this.context.getManager()!;
      const payerId = await this.payerOf(tenantId);
      if (!payerId) throw new Error('The workspace does not share a plan');
      const scope = (id: string) =>
        manager.query("SELECT set_config('app.current_tenant_id', $1, true)", [
          id,
        ]);
      // Whatever the transaction had is what it gets back.
      const [before] = await manager.query<Array<{ id: string }>>(
        "SELECT current_setting('app.current_tenant_id', true) AS id",
      );
      return runAsSharedPlanPayer(payerId, async () => {
        await scope(payerId);
        let failed = true;
        try {
          await manager.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [`fiscal:${payerId}`],
          );
          const result = await work(payerId);
          failed = false;
          return result;
        } finally {
          // After a failed statement the transaction is aborted and the rollback discards the
          // setting; the original error must be the one that surfaces.
          await scope(before.id).catch((error: unknown) => {
            if (!failed) throw error;
          });
        }
      });
    });
  }
  async recordPayer(input: {
    tenantId: string;
    reservationId: string;
    payerPeriodId: string | null;
    amount: number;
    documentType: string;
    product?: { bucket: NoteBucket; productPeriodId: string };
  }): Promise<void> {
    const paid = await this.asPayer(input.tenantId, async (payerId) => {
      if (input.payerPeriodId) return { payerId, debitId: undefined };
      const debitId = randomUUID();
      // Nothing about the shared workspace's document or customer reaches the payer.
      await this.manager.insert(CreditTransactionOrmEntity, {
        id: debitId,
        tenantId: payerId,
        amount: input.amount,
        type: 'invoice_authorized',
        source: input.product ? undefined : 'avulso',
        noteBucket: input.product?.bucket,
        productPeriodId: input.product?.productPeriodId,
        reservedDocumentType: input.documentType,
        isReservation: false,
        description: PAYER_DEBIT_DESCRIPTION,
        createdAt: new Date(),
      });
      return { payerId, debitId };
    });
    await runWithTenant(input.tenantId, async () => {
      await this.manager.update(
        CreditTransactionOrmEntity,
        { id: input.reservationId, tenantId: input.tenantId },
        {
          paidByTenantId: paid.payerId,
          paidPeriodId: input.payerPeriodId ?? undefined,
          paidTransactionId: paid.debitId,
        },
      );
    });
  }
  payerReservation(ref: DocumentRef): Promise<PayerReservation | null> {
    return runWithTenant(ref.tenantId, async () => {
      requireTenantId(ref.tenantId);
      const row = await this.manager.findOneBy(CreditTransactionOrmEntity, {
        ...(ref.type === 'nfse'
          ? { reservedInvoiceId: ref.id }
          : { reservedNfeDocumentId: ref.id }),
        tenantId: ref.tenantId,
        isReservation: true,
      });
      return row?.paidByTenantId
        ? {
            paidByTenantId: row.paidByTenantId,
            paidPeriodId: row.paidPeriodId ?? null,
            paidTransactionId: row.paidTransactionId ?? null,
          }
        : null;
    });
  }
  refundPayerDebit(payerTenantId: string, debitId: string): Promise<void> {
    return runWithTenant(payerTenantId, async () => {
      const debit = await this.manager.findOneByOrFail(
        CreditTransactionOrmEntity,
        { id: debitId, tenantId: payerTenantId },
      );
      await this.manager.insert(CreditTransactionOrmEntity, {
        id: randomUUID(),
        tenantId: payerTenantId,
        amount: -debit.amount,
        type: 'invoice_rejected',
        source: debit.source,
        relatedTransactionId: debit.id,
        reservedDocumentType: debit.reservedDocumentType,
        isReservation: false,
        description: 'Devolução de nota de um workspace que usa este plano',
        createdAt: new Date(),
      });
    });
  }
  /** A shared workspace: the payer's plan and period, counted on the workspace's own row. */
  private sharedCurrent(tenantId: string, now: Date): Promise<CurrentBilling> {
    return this.locked(tenantId, async () => {
      const payer = await this.asPayer(tenantId, async (payerTenantId) => ({
        ...(await this.current(payerTenantId, now)),
        payerTenantId,
        avulso: await this.avulsoBalance(payerTenantId),
        packUnits: await this.packBalance(payerTenantId),
      }));
      const payerProducts = await this.asPayer(tenantId, (payerTenantId) =>
        this.productUsage(payerTenantId, payer.period.id),
      );
      const tenant = await this.manager.findOneByOrFail(TenantOrmEntity, {
        id: tenantId,
      });
      const monthlyLimit = tenant.monthlyNoteLimit ?? null;
      const repo = this.manager.getRepository(BillingUsagePeriod);
      let period = await repo.findOneBy({
        tenantId,
        planSlug: SHARED_PERIOD_SLUG,
        periodStart: payer.period.periodStart,
      });
      if (!period) {
        period = repo.create({
          tenantId,
          planSlug: SHARED_PERIOD_SLUG,
          periodStart: payer.period.periodStart,
          periodEnd: payer.period.periodEnd,
          included: monthlyLimit ?? 0,
          productIncluded: 0,
          unlimited: false,
          authorized: 0,
          reserved: 0,
          customerId: null,
          subscriptionId: null,
        });
        await repo.insert(period);
      }
      return {
        plan: payer.plan,
        billing: payer.billing,
        period,
        sharing: {
          payerTenantId: payer.payerTenantId,
          monthlyLimit,
          workspaceName: tenant.name,
          payerPeriod: payer.period,
          payerAvulsoBalance: payer.avulso,
          payerProductUsed: payerProducts.authorized + payerProducts.reserved,
          payerPackUnits: payer.packUnits,
        },
      };
    });
  }
  async current(tenantId: string, now = new Date()): Promise<CurrentBilling> {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const tenant = await this.manager.findOneByOrFail(TenantOrmEntity, {
        id: tenantId,
      });
      if (tenant.billingTenantId) return this.sharedCurrent(tenantId, now);
      const plan = tenant.planId
        ? await this.manager.findOneByOrFail(PlanOrmEntity, {
            id: tenant.planId,
          })
        : await this.manager.findOneByOrFail(PlanOrmEntity, { slug: 'free' });
      const billing = await this.billing(tenantId);
      const paid = plan.slug !== 'free';
      let { start, end } = calendarPeriod(now);
      if (paid && billing?.currentPeriodStart && billing.currentPeriodEnd) {
        start = billing.currentPeriodStart;
        end = billing.currentPeriodEnd;
        if (now >= end) {
          // Annual plans stay paid across many months: land on the month that contains `now`.
          const rolled = rollPeriod(start, end, billing.paidUntil, now);
          if (rolled.end > now) {
            start = rolled.start;
            end = rolled.end;
          } else {
            start = end;
            end = nextMonth(end);
          }
        }
      }
      const repo = this.manager.getRepository(BillingUsagePeriod);
      let period = await repo.findOneBy({
        tenantId,
        planSlug: plan.slug,
        periodStart: start,
      });
      if (!period) {
        period = repo.create({
          tenantId,
          planSlug: plan.slug,
          periodStart: start,
          periodEnd: end,
          included: plan.monthlyCreditAllowance,
          productIncluded: plan.productNoteAllowance,
          unlimited: plan.unlimitedNotes,
          authorized: 0,
          reserved: 0,
          customerId: paid ? (billing?.stripeCustomerId ?? null) : null,
          subscriptionId: paid ? (billing?.stripeSubscriptionId ?? null) : null,
        });
        await repo.insert(period);
      } else if (period.productIncluded === null || period.unlimited === null) {
        // Opened by the previous API version while this one was being deployed.
        period.productIncluded ??= plan.productNoteAllowance;
        period.unlimited ??= plan.unlimitedNotes;
        await repo.update(
          { id: period.id, tenantId },
          {
            productIncluded: period.productIncluded,
            unlimited: period.unlimited,
          },
        );
      }
      return { plan, billing, period };
    });
  }
  billing(tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.manager.findOneBy(TenantBillingOrmEntity, { tenantId });
    });
  }
  async saveBilling(tenantId: string, patch: Partial<BillingState>) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const {
        stripeCustomerId,
        stripeSubscriptionId,
        stripeStatus,
        paidUntil,
        pendingPlanSlug,
        cancelAtPeriodEnd,
        currentPeriodStart,
        currentPeriodEnd,
        billingEmail,
        checkoutState,
      } = patch;
      await this.manager.upsert(
        TenantBillingOrmEntity,
        {
          stripeCustomerId,
          stripeSubscriptionId,
          stripeStatus,
          paidUntil,
          pendingPlanSlug,
          cancelAtPeriodEnd,
          currentPeriodStart,
          currentPeriodEnd,
          billingEmail,
          checkoutState,
          tenantId,
        },
        ['tenantId'],
      );
    });
  }
  plan(slug: string) {
    return this.manager.findOneBy(PlanOrmEntity, { slug });
  }
  async setPlan(tenantId: string, planId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      await this.manager.update(TenantOrmEntity, { id: tenantId }, { planId });
    });
  }
  async savePeriod(period: BillingPeriodState, tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      await persistTenantEntity(
        this.manager.getRepository(BillingUsagePeriod),
        this.manager.create(BillingUsagePeriod, period),
        tenantId,
        ['periodStart', 'periodEnd', 'planSlug'],
      );
    });
  }
  period(id: string, tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.manager.findOneBy(BillingUsagePeriod, { id, tenantId });
    });
  }
  async reservedPeriod(invoiceId: string, tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.manager.findOneBy(CreditTransactionOrmEntity, {
        reservedInvoiceId: invoiceId,
        tenantId,
        isReservation: true,
      });
      return row?.periodId ?? null;
    });
  }
  async reservedPeriodFor(ref: DocumentRef) {
    if (ref.type === 'nfse') return this.reservedPeriod(ref.id, ref.tenantId);
    // The NFC-e lives in the NF-e table: its reservation uses the same column.
    if (ref.type !== 'nfe' && ref.type !== 'nfce')
      throw new Error(`No credit reservation for ${String(ref.type)}`);
    return runWithTenant(ref.tenantId, async () => {
      requireTenantId(ref.tenantId);
      const row = await this.manager.findOneBy(CreditTransactionOrmEntity, {
        reservedNfeDocumentId: ref.id,
        tenantId: ref.tenantId,
        isReservation: true,
      });
      return row?.periodId ?? null;
    });
  }
  avulsoBalance(tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const row = await this.manager
        .getRepository(CreditTransactionOrmEntity)
        .createQueryBuilder('t')
        .select('COALESCE(SUM(t.amount), 0)', 'sum')
        .where('t.tenant_id = :tenantId', { tenantId })
        .andWhere("t.source IN ('avulso', 'bonus')")
        .getRawOne<{ sum: string }>();
      return Number(row?.sum ?? 0);
    });
  }
  /** Product rows of a tenant that were not given back. */
  private productRows(tenantId: string) {
    const refunds = this.manager
      .getRepository(CreditTransactionOrmEntity)
      .createQueryBuilder('refund')
      .select('1')
      .where(
        'refund.related_transaction_id = t.id AND refund.tenant_id = :tenantId',
        { tenantId },
      )
      .andWhere("refund.type = 'invoice_rejected'");
    return this.manager
      .getRepository(CreditTransactionOrmEntity)
      .createQueryBuilder('t')
      .select('COUNT(*) FILTER (WHERE NOT t.is_reservation)', 'authorized')
      .addSelect('COUNT(*) FILTER (WHERE t.is_reservation)', 'reserved')
      .where('t.tenant_id = :tenantId', { tenantId })
      .andWhere("t.type = 'invoice_authorized'")
      .andWhere(`NOT EXISTS (${refunds.getQuery()})`);
  }
  private async count(
    rows: ReturnType<TypeOrmBillingRepository['productRows']>,
  ): Promise<NoteCount> {
    const row = await rows.getRawOne<{
      authorized: string;
      reserved: string;
    }>();
    return {
      authorized: Number(row?.authorized ?? 0),
      reserved: Number(row?.reserved ?? 0),
    };
  }
  productUsage(tenantId: string, periodId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.count(
        this.productRows(tenantId).andWhere(
          "t.product_period_id = :periodId AND t.note_bucket = 'product'",
          { periodId },
        ),
      );
    });
  }
  productNotes(tenantId: string, periodId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const { authorized, reserved } = await this.count(
        this.productRows(tenantId).andWhere('t.product_period_id = :periodId', {
          periodId,
        }),
      );
      return authorized + reserved;
    });
  }
  sharedProductNotes(tenantId: string, periodId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      return this.count(
        this.productRows(tenantId).andWhere(
          "t.period_id = :periodId AND t.reserved_document_type IN ('nfe', 'nfce')",
          { periodId },
        ),
      );
    });
  }
  packBalance(tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const opened = await this.manager
        .getRepository(CreditTransactionOrmEntity)
        .createQueryBuilder('t')
        .select('COALESCE(SUM(t.pack_units), 0)', 'units')
        .where('t.tenant_id = :tenantId', { tenantId })
        .andWhere('t.pack_units IS NOT NULL')
        .getRawOne<{ units: string }>();
      const used = await this.count(
        this.productRows(tenantId).andWhere("t.note_bucket = 'pack'"),
      );
      return Number(opened?.units ?? 0) - used.authorized - used.reserved;
    });
  }
  async openPack(tenantId: string): Promise<void> {
    await runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      await this.manager.insert(CreditTransactionOrmEntity, {
        id: randomUUID(),
        tenantId,
        amount: -1,
        type: 'invoice_authorized',
        source: 'avulso',
        packUnits: PRODUCT_NOTES_PER_AVULSO,
        isReservation: false,
        description: `Pacote de ${PRODUCT_NOTES_PER_AVULSO} NF-e/NFC-e`,
        createdAt: new Date(),
      });
    });
  }
  dailyUsage(tenantId: string) {
    return runWithTenant(tenantId, async () => {
      requireTenantId(tenantId);
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const refunds = this.manager
        .getRepository(CreditTransactionOrmEntity)
        .createQueryBuilder('refund')
        .select('1')
        .where(
          'refund.related_transaction_id = r.id AND refund.tenant_id = :tenantId',
          { tenantId },
        );
      return this.manager
        .getRepository(CreditTransactionOrmEntity)
        .createQueryBuilder('r')
        .where('r.tenant_id = :tenantId', { tenantId })
        .andWhere('r.created_at >= :today', { today })
        .andWhere(
          "r.type = 'invoice_authorized' AND (r.reserved_invoice_id IS NOT NULL OR r.reserved_nfe_document_id IS NOT NULL)",
        )
        .andWhere(`NOT EXISTS (${refunds.getQuery()})`)
        .getCount();
    });
  }
  async customerTenant(customerId: string) {
    return runAsSystem('verified-provider-event', async () => {
      return (
        (
          await this.manager.findOneBy(TenantBillingOrmEntity, {
            stripeCustomerId: customerId,
          })
        )?.tenantId ?? null
      );
    });
  }
  eventSeen(id: string) {
    return this.manager.existsBy(WebhookEventOrmEntity, {
      provider: 'stripe',
      providerEventId: id,
    });
  }
  async recordEvent(id: string, type: string, hash: string) {
    const now = new Date();
    await this.manager.insert(WebhookEventOrmEntity, {
      id: randomUUID(),
      provider: 'stripe',
      providerEventId: id,
      eventType: type,
      payloadSha256: hash,
      status: 'processed',
      attempts: 1,
      availableAt: now,
      receivedAt: now,
      processedAt: now,
    });
  }
}
