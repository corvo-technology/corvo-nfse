import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PricingService } from '@/modules/plans/application/pricing.service';
import { readMonitorConfig } from '@/modules/monitoring/monitor.config';
import type { PlatformBusiness } from '../../platform-admin.contract';
import type { PlatformQuery } from '../platform-read-session';
import { PlatformReadSession } from '../platform-read-session';
import { schemaQualifier } from './schema-qualifier';

const BRT_OFFSET_MS = 3 * 3_600_000; // UTC-3 fixed (no DST)

/** Start (UTC instant) of the current America/Sao_Paulo month. */
export function saoPauloMonthStart(now: Date): Date {
  const shifted = new Date(now.getTime() - BRT_OFFSET_MS);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) +
      BRT_OFFSET_MS,
  );
}

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v ?? 0);

export const PAID_SLUGS = ['solo', 'equipe', 'empresa', 'escala'] as const;

@Injectable()
export class PlatformBusinessReadRepository {
  private readonly t: (table: string) => string;

  constructor(
    private readonly session: PlatformReadSession,
    @InjectDataSource() dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly pricing: PricingService,
  ) {
    this.t = schemaQualifier(dataSource);
  }

  async snapshot(now: Date): Promise<PlatformBusiness> {
    const monthStart = saoPauloMonthStart(now);
    const billingOn = readMonitorConfig(this.config).billingEnabled;

    return this.session.run(async (q) => {
      const documents = await this.documents(q, monthStart);
      const billing = billingOn ? await this.billing(q, monthStart, now) : null;
      return { monthStart: monthStart.toISOString(), billing, documents };
    });
  }

  private async documents(
    q: PlatformQuery,
    monthStart: Date,
  ): Promise<PlatformBusiness['documents']> {
    const [nfse] = await q<Row>(
      `SELECT count(*) FILTER (WHERE authorized_at >= $1) AS authorized,
              count(*) FILTER (WHERE status = 'rejected' AND updated_at >= $1) AS rejected
         FROM ${this.t('nfse_invoices')}
        WHERE environment = 'live'
          AND (authorized_at >= $1 OR (status = 'rejected' AND updated_at >= $1))`,
      [monthStart],
    );
    const nfeRows = await q<Row>(
      `SELECT model,
              count(*) FILTER (WHERE authorized_at >= $1) AS authorized,
              count(*) FILTER (WHERE status = 'rejected' AND updated_at >= $1) AS rejected
         FROM ${this.t('nfe_documents')}
        WHERE environment = 'live' AND model IN (55, 65)
          AND (authorized_at >= $1 OR (status = 'rejected' AND updated_at >= $1))
        GROUP BY model`,
      [monthStart],
    );
    const of = (model: number) => {
      const r = nfeRows.find((x) => num(x.model) === model);
      return { authorized: num(r?.authorized), rejected: num(r?.rejected) };
    };
    return {
      nfse: {
        authorized: num(nfse?.authorized),
        rejected: num(nfse?.rejected),
      },
      nfe: of(55),
      nfce: of(65),
    };
  }

  private async billing(
    q: PlatformQuery,
    monthStart: Date,
    now: Date,
  ): Promise<NonNullable<PlatformBusiness['billing']>> {
    // Active = paid plan, status active and the payment still covers now (no grace here: an
    // expired period does not count). Card = a live Stripe subscription; a plan paid by Pix has none.
    // The cycle comes from the latest paid plan payment of the workspace.
    const subs = await q<Row>(
      `SELECT p.slug AS plan_slug,
              (b.stripe_subscription_id IS NOT NULL) AS card,
              coalesce(last_pay.cycle, 'monthly') AS cycle,
              count(*) AS n
         FROM ${this.t('tenant_billing')} b
         JOIN ${this.t('tenants')} tn ON tn.id = b.tenant_id
         JOIN ${this.t('plans')} p ON p.id = tn.plan_id
         LEFT JOIN LATERAL (
           SELECT pi.cycle FROM ${this.t('payment_intents')} pi
            WHERE pi.tenant_id = b.tenant_id AND pi.kind = 'plan' AND pi.status = 'paid'
            ORDER BY pi.paid_at DESC NULLS LAST LIMIT 1
         ) last_pay ON true
        WHERE b.stripe_status = 'active' AND b.paid_until > $1
          AND p.slug = ANY($2::text[])
        GROUP BY 1, 2, 3`,
      [now, [...PAID_SLUGS]],
    );
    const byPlan = new Map<string, number>();
    const byMethod = { card: 0, pix: 0 };
    let mrrCents = 0;
    let total = 0;
    for (const r of subs) {
      const n = num(r.n);
      const slug = String(r.plan_slug);
      const annual = r.cycle === 'annual';
      total += n;
      byPlan.set(slug, (byPlan.get(slug) ?? 0) + n);
      byMethod[r.card ? 'card' : 'pix'] += n;
      const quote = this.pricing.calculateQuote(
        slug as (typeof PAID_SLUGS)[number],
        annual ? 'annual' : 'monthly',
      );
      // Annual: the yearly charge divided by 12.
      const monthly = annual
        ? quote.chargeTotalCents / 12
        : quote.chargeTotalCents;
      mrrCents += Math.round(monthly * n);
    }

    const [flow] = await q<Row>(
      `SELECT
         (SELECT count(*) FROM (
            SELECT tenant_id FROM ${this.t('payment_intents')}
             WHERE kind = 'plan' AND status = 'paid'
             GROUP BY tenant_id HAVING min(paid_at) >= $1) first_paid) AS new_n,
         (SELECT count(*) FROM ${this.t('tenant_billing')}
           WHERE (stripe_status IN ('canceled', 'incomplete_expired') AND updated_at >= $1)
              OR (stripe_status = 'active' AND paid_until >= $1 AND paid_until < $2)) AS canceled_n,
         (SELECT coalesce(sum(amount_cents), 0) FROM ${this.t('payment_intents')}
           WHERE status = 'paid' AND paid_at >= $1) AS revenue,
         (SELECT count(*) FROM ${this.t('payment_intents')}
           WHERE status IN ('pending', 'expired') AND created_at >= $1) AS abandoned`,
      [monthStart, now],
    );

    return {
      activeSubscribers: {
        total,
        byPlan: [...byPlan.entries()]
          .map(([planSlug, count]) => ({ planSlug, count }))
          .sort((a, b) => b.count - a.count),
        byMethod,
      },
      mrrCents,
      newThisMonth: num(flow?.new_n),
      canceledThisMonth: num(flow?.canceled_n),
      revenueThisMonthCents: num(flow?.revenue),
      abandonedCheckouts: num(flow?.abandoned),
    };
  }
}
