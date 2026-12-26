import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runAsSystem } from '@/infra/persistence/typeorm/tenant-context.storage';
import { TypeOrmRepositoryHelper } from '@/infra/persistence/typeorm/typeorm-repository.helper';
import { UnitOfWorkPort } from '@/infra/transactions/unit-of-work.port';
import {
  ownedWorkspaceSql,
  workspaceOwnerId,
} from '@/modules/auth/domain/workspace-owner';
import { schemaQualifier } from '@/modules/platform-admin/infra/read/schema-qualifier';
import {
  ReferralRepository,
  type AdminCommission,
  type AdminPayout,
  type AdminTotals,
  type CommissionEntry,
  type CommissionPosition,
  type FlaggedPayment,
  type NewCommission,
  type Payout,
  type Referral,
  type ReferralBalance,
  type ReferralParticipant,
  type ReferredPerson,
} from '../domain/referral.repository';

const PAYOUT_COLUMNS = `p.id, p.referrer_user_id AS "referrerUserId", p.amount_cents AS "amountCents",
  p.pix_key_enc AS "pixKeyEnc", p.pix_key_mask AS "pixKeyMask", p.status,
  p.reject_reason AS "rejectReason", p.requested_at AS "requestedAt", p.decided_at AS "decidedAt"`;

/** The referral tables, in raw SQL with schema-qualified names. */
@Injectable()
export class TypeOrmReferralRepository extends ReferralRepository {
  private readonly t: (table: string) => string;

  constructor(
    @InjectDataSource() dataSource: DataSource,
    private readonly helper: TypeOrmRepositoryHelper,
    private readonly unitOfWork: UnitOfWorkPort,
  ) {
    super();
    this.t = schemaQualifier(dataSource);
  }

  /** Runs on the current transaction, if any, with the current database scope. */
  private query<R>(sql: string, params: unknown[] = []): Promise<R[]> {
    return this.helper.manager().query<R[]>(sql, params);
  }

  private async one<R>(sql: string, params: unknown[] = []): Promise<R | null> {
    return (await this.query<R>(sql, params))[0] ?? null;
  }

  /** UPDATE/DELETE ... RETURNING: the rows that really changed. */
  private async change<R>(sql: string, params: unknown[]): Promise<R[]> {
    const [rows] = await this.helper
      .manager()
      .query<[R[], number]>(sql, params);
    return rows;
  }

  write<T>(work: () => Promise<T>): Promise<T> {
    return runAsSystem('referrals', () => this.unitOfWork.execute(work));
  }

  async lockPerson(userId: string): Promise<void> {
    await this.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `referral:${userId}`,
    ]);
  }

  participant(userId: string) {
    return this.one<ReferralParticipant>(
      `SELECT code, terms_version AS "termsVersion", pix_key_enc AS "pixKeyEnc",
              pix_key_mask AS "pixKeyMask"
         FROM ${this.t('referral_participants')} WHERE auth_user_id = $1`,
      [userId],
    );
  }

  referrerByCode(code: string) {
    return this.one<{ id: string; email: string }>(
      `SELECT u.id, u.email FROM ${this.t('referral_participants')} p
         JOIN ${this.t('auth_users')} u ON u.id = p.auth_user_id
        WHERE p.code = $1`,
      [code],
    );
  }

  async createParticipant(userId: string, code: string, version: string) {
    await this.query(
      `INSERT INTO ${this.t('referral_participants')}
         (auth_user_id, code, terms_version, terms_accepted_at, acceptances)
       VALUES ($1, $2, $3::varchar, now(),
               jsonb_build_array(jsonb_build_object('version', $3::varchar, 'at', now())))`,
      [userId, code, version],
    );
  }

  async recordAcceptance(userId: string, version: string) {
    await this.query(
      `UPDATE ${this.t('referral_participants')}
          SET terms_version = $2::varchar, terms_accepted_at = now(),
              acceptances = acceptances || jsonb_build_array(
                jsonb_build_object('version', $2::varchar, 'at', now()))
        WHERE auth_user_id = $1`,
      [userId, version],
    );
  }

  async savePixKey(userId: string, encrypted: string, mask: string) {
    await this.query(
      `UPDATE ${this.t('referral_participants')} SET pix_key_enc = $2, pix_key_mask = $3
        WHERE auth_user_id = $1`,
      [userId, encrypted, mask],
    );
  }

  async createReferral(referrerUserId: string, referredUserId: string) {
    await this.query(
      `INSERT INTO ${this.t('referrals')} (referrer_user_id, referred_user_id)
       VALUES ($1, $2) ON CONFLICT (referred_user_id) DO NOTHING`,
      [referrerUserId, referredUserId],
    );
  }

  async ownerOfWorkspace(tenantId: string) {
    const workspace = await this.one<{
      id: string;
      ownerUserId: string | null;
    }>(
      `SELECT id, owner_user_id AS "ownerUserId" FROM ${this.t('tenants')} WHERE id = $1`,
      [tenantId],
    );
    return workspace && workspaceOwnerId(workspace);
  }

  lockReferralOf(referredUserId: string) {
    return this.one<Referral>(
      `SELECT id, referrer_user_id AS "referrerUserId", referred_user_id AS "referredUserId",
              first_payment_at AS "firstPaymentAt", first_plan_payment_id AS "firstPlanPaymentId"
         FROM ${this.t('referrals')} r WHERE referred_user_id = $1
          -- A referrer whose account was deleted earns nothing more.
          AND EXISTS (SELECT 1 FROM ${this.t('auth_users')} u WHERE u.id = r.referrer_user_id)
          FOR UPDATE OF r`,
      [referredUserId],
    );
  }

  async saveMilestones(
    referralId: string,
    firstPaymentAt: Date,
    firstPlanPaymentId: string | null,
  ) {
    await this.query(
      `UPDATE ${this.t('referrals')}
          SET first_payment_at = $2,
              first_plan_payment_id = COALESCE(first_plan_payment_id, $3)
        WHERE id = $1`,
      [referralId, firstPaymentAt, firstPlanPaymentId],
    );
  }

  async counts(referrerUserId: string) {
    const [row] = await this.query<{ signups: string; paying: string }>(
      `SELECT COUNT(*) AS signups, COUNT(first_payment_at) AS paying
         FROM ${this.t('referrals')} WHERE referrer_user_id = $1`,
      [referrerUserId],
    );
    return { signups: Number(row.signups), paying: Number(row.paying) };
  }

  async referredBy(referrerUserId: string, limit: number) {
    const rows = await this.query<
      Omit<ReferredPerson, 'commissionCents'> & { commissionCents: string }
    >(
      `SELECT r.id, u.name, r.created_at AS "signedUpAt", r.first_payment_at AS "firstPaymentAt",
              (SELECT COALESCE(SUM(c.amount_cents - c.reversed_cents), 0)
                 FROM ${this.t('referral_commissions')} c WHERE c.referral_id = r.id) AS "commissionCents"
         FROM ${this.t('referrals')} r
         LEFT JOIN ${this.t('auth_users')} u ON u.id = r.referred_user_id
        WHERE r.referrer_user_id = $1 ORDER BY r.created_at DESC, r.id LIMIT $2`,
      [referrerUserId, limit],
    );
    return rows.map((row) => ({
      ...row,
      commissionCents: Number(row.commissionCents),
    }));
  }

  async flaggedPayments(limit: number) {
    const rows = await this.query<{ id: string }>(
      `SELECT id FROM ${this.t('payment_intents')}
        WHERE referral_sync ORDER BY paid_at ASC, created_at ASC, id LIMIT $1`,
      [limit],
    );
    return rows.map((row) => row.id);
  }

  lockFlaggedPayment(id: string) {
    return this.one<FlaggedPayment>(
      `SELECT id, tenant_id AS "tenantId", kind, cycle,
              COALESCE(paid_cents, amount_cents) AS "paidCents",
              refunded_cents AS "refundedCents", paid_at AS "paidAt",
              COALESCE(referral_eligible, false) AS eligible, referral_rules AS "rules"
         FROM ${this.t('payment_intents')}
        WHERE id = $1 AND referral_sync FOR UPDATE SKIP LOCKED`,
      [id],
    );
  }

  async clearPaymentFlag(id: string) {
    await this.query(
      `UPDATE ${this.t('payment_intents')} SET referral_sync = false WHERE id = $1`,
      [id],
    );
  }

  commissionOfPayment(paymentId: string) {
    return this.one<{
      id: string;
      referrerUserId: string;
      amountCents: number;
    }>(
      `SELECT id, referrer_user_id AS "referrerUserId", amount_cents AS "amountCents"
         FROM ${this.t('referral_commissions')} WHERE payment_intent_id = $1`,
      [paymentId],
    );
  }

  async cycleAlreadyEarned(paymentId: string, days: number) {
    const row = await this.one(
      `SELECT 1 FROM ${this.t('payment_intents')} p
         JOIN ${this.t('payment_intents')} o
           ON o.tenant_id = p.tenant_id AND o.id <> p.id AND o.provider = p.provider
          AND o.kind = p.kind AND o.cycle = p.cycle AND o.plan_slug = p.plan_slug
          AND o.amount_cents = p.amount_cents
         JOIN ${this.t('referral_commissions')} c ON c.payment_intent_id = o.id
        WHERE p.id = $1 AND p.provider = 'woovi' AND p.kind = 'plan' AND p.cycle = 'monthly'
          AND c.paid_at > p.paid_at - make_interval(days => $2)
          AND c.paid_at < p.paid_at + make_interval(days => $2)
        LIMIT 1`,
      [paymentId, days],
    );
    return row !== null;
  }

  async createCommission(c: NewCommission) {
    await this.query(
      `INSERT INTO ${this.t('referral_commissions')}
         (referral_id, referrer_user_id, referred_user_id, payment_intent_id, kind, base_cents,
          first_percent, recurring_percent, amount_cents, reversed_cents, paid_at, available_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (payment_intent_id) DO NOTHING`,
      [
        c.referral.id,
        c.referral.referrerUserId,
        c.referral.referredUserId,
        c.paymentId,
        c.kind,
        c.baseCents,
        c.firstPercent,
        c.recurringPercent,
        c.amountCents,
        c.reversedCents,
        c.paidAt,
        c.availableAt,
      ],
    );
  }

  async setReversed(id: string, reversedCents: number) {
    await this.query(
      `UPDATE ${this.t('referral_commissions')} SET reversed_cents = $2
        WHERE id = $1 AND cancelled_at IS NULL`,
      [id, reversedCents],
    );
  }

  async commissionOwner(id: string) {
    const row = await this.one<{ userId: string }>(
      `SELECT referrer_user_id AS "userId" FROM ${this.t('referral_commissions')} WHERE id = $1`,
      [id],
    );
    return row?.userId ?? null;
  }

  async cancelCommission(id: string, reason: string) {
    const [row] = await this.change<{ amount_cents: number }>(
      `UPDATE ${this.t('referral_commissions')}
          SET reversed_cents = amount_cents, cancelled_at = now(), cancel_reason = $2
        WHERE id = $1 AND cancelled_at IS NULL RETURNING amount_cents`,
      [id, reason],
    );
    return row?.amount_cents ?? null;
  }

  commissionsBy(referrerUserId: string, limit: number) {
    return this.query<CommissionEntry>(
      `SELECT c.id, u.name AS "referredName", c.kind, c.paid_at AS "paidAt",
              c.available_at AS "availableAt", c.amount_cents AS "amountCents",
              c.reversed_cents AS "reversedCents", p.status AS "payoutStatus"
         FROM ${this.t('referral_commissions')} c
         LEFT JOIN ${this.t('referral_payouts')} p ON p.id = c.payout_id
         LEFT JOIN ${this.t('auth_users')} u ON u.id = c.referred_user_id
        WHERE c.referrer_user_id = $1 ORDER BY c.paid_at DESC, c.id LIMIT $2`,
      [referrerUserId, limit],
    );
  }

  adminCommissions(limit: number, after: CommissionPosition | null) {
    return this.query<AdminCommission>(
      `SELECT c.id, a.email AS "referrerEmail", b.email AS "referredEmail", c.kind, COALESCE(i.provider, kept.provider) AS provider,
              c.paid_at AS "paidAt", c.amount_cents AS "amountCents",
              c.reversed_cents AS "reversedCents", c.cancel_reason AS "cancelReason",
              to_char(c.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "sortKey"
         FROM ${this.t('referral_commissions')} c
         LEFT JOIN ${this.t('auth_users')} a ON a.id = c.referrer_user_id
         LEFT JOIN ${this.t('auth_users')} b ON b.id = c.referred_user_id
         LEFT JOIN ${this.t('payment_intents')} i ON i.id = c.payment_intent_id
         -- The payment of a workspace that was erased.
         LEFT JOIN ${this.t('retained_payments')} kept ON kept.id = c.payment_intent_id
        ${after ? 'WHERE (c.paid_at, c.id) < ($2::timestamptz, $3::uuid)' : ''}
        ORDER BY c.paid_at DESC, c.id DESC LIMIT $1`,
      after ? [limit, after.paidAt, after.id] : [limit],
    );
  }

  /** Always a sum over commissions and payouts: nothing is stored or moved by a job. */
  async balance(userId: string, now: Date): Promise<ReferralBalance> {
    const [row] = await this.query<Record<string, string>>(
      `SELECT c.released, c.pending, p.taken, p.paid, p.paid_count, p.open_count
         FROM (SELECT COALESCE(SUM(amount_cents - reversed_cents) FILTER (WHERE available_at <= $2), 0) AS released,
                      COALESCE(SUM(amount_cents - reversed_cents) FILTER (WHERE available_at > $2), 0) AS pending
                 FROM ${this.t('referral_commissions')} WHERE referrer_user_id = $1) c,
              (SELECT COALESCE(SUM(amount_cents) FILTER (WHERE status <> 'rejected'), 0) AS taken,
                      COALESCE(SUM(amount_cents) FILTER (WHERE status = 'paid'), 0) AS paid,
                      COUNT(*) FILTER (WHERE status = 'paid') AS paid_count,
                      COUNT(*) FILTER (WHERE status = 'requested') AS open_count
                 FROM ${this.t('referral_payouts')} WHERE referrer_user_id = $1) p`,
      [userId, now],
    );
    return {
      availableCents: Number(row.released) - Number(row.taken),
      pendingCents: Number(row.pending),
      paidCents: Number(row.paid),
      paidCount: Number(row.paid_count),
      hasOpenPayout: Number(row.open_count) > 0,
    };
  }

  payoutsBy(userId: string, limit: number) {
    return this.query<Payout>(
      `SELECT ${PAYOUT_COLUMNS} FROM ${this.t('referral_payouts')} p
        WHERE p.referrer_user_id = $1 ORDER BY p.requested_at DESC, p.id LIMIT $2`,
      [userId, limit],
    );
  }

  payoutByKey(userId: string, idempotencyKey: string) {
    return this.one<Payout>(
      `SELECT ${PAYOUT_COLUMNS} FROM ${this.t('referral_payouts')} p
        WHERE p.referrer_user_id = $1 AND p.idempotency_key = $2`,
      [userId, idempotencyKey],
    );
  }

  payout(id: string) {
    return this.one<Payout>(
      `SELECT ${PAYOUT_COLUMNS} FROM ${this.t('referral_payouts')} p WHERE p.id = $1`,
      [id],
    );
  }

  async createPayout(input: {
    userId: string;
    amountCents: number;
    pixKeyEnc: string;
    pixKeyMask: string;
    idempotencyKey: string;
    now: Date;
  }) {
    const [row] = await this.query<Payout>(
      `INSERT INTO ${this.t('referral_payouts')} AS p
         (referrer_user_id, amount_cents, pix_key_enc, pix_key_mask, idempotency_key, requested_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${PAYOUT_COLUMNS}`,
      [
        input.userId,
        input.amountCents,
        input.pixKeyEnc,
        input.pixKeyMask,
        input.idempotencyKey,
        input.now,
      ],
    );
    await this.query(
      `UPDATE ${this.t('referral_commissions')} SET payout_id = $2
        WHERE referrer_user_id = $1 AND payout_id IS NULL AND available_at <= $3`,
      [input.userId, row.id, input.now],
    );
    return row;
  }

  async decidePayout(
    id: string,
    status: 'paid' | 'rejected',
    reason: string | null,
    actorUserId: string,
  ) {
    // The condition on the status is what stops two clicks from paying twice.
    const [row] = await this.change<Payout>(
      `UPDATE ${this.t('referral_payouts')} AS p
          SET status = $2, reject_reason = $3, decided_at = now(), decided_by = $4
        WHERE p.id = $1 AND p.status = 'requested' AND p.referrer_user_id <> $4
        RETURNING ${PAYOUT_COLUMNS}`,
      [id, status, reason, actorUserId],
    );
    if (row && status === 'rejected')
      await this.query(
        `UPDATE ${this.t('referral_commissions')} SET payout_id = NULL WHERE payout_id = $1`,
        [id],
      );
    return row ?? null;
  }

  async adminPayouts(open: boolean, limit: number) {
    const rows = await this.query<
      Omit<AdminPayout, 'payingReferrals'> & { payingReferrals: string }
    >(
      `SELECT ${PAYOUT_COLUMNS}, u.name, u.email,
              (SELECT COUNT(first_payment_at) FROM ${this.t('referrals')} r
                WHERE r.referrer_user_id = p.referrer_user_id) AS "payingReferrals"
         FROM ${this.t('referral_payouts')} p
         LEFT JOIN ${this.t('auth_users')} u ON u.id = p.referrer_user_id
        WHERE (p.status = 'requested') = $1
        ORDER BY p.requested_at ${open ? 'ASC' : 'DESC'}, p.id LIMIT $2`,
      [open, limit],
    );
    return rows.map((row) => ({
      ...row,
      payingReferrals: Number(row.payingReferrals),
    }));
  }

  async adminTotals(now: Date): Promise<AdminTotals> {
    const [row] = await this.query<Record<string, string>>(
      `SELECT
         (SELECT COUNT(*) FROM ${this.t('referral_payouts')} WHERE status = 'requested') AS waiting_count,
         (SELECT COALESCE(SUM(amount_cents), 0) FROM ${this.t('referral_payouts')} WHERE status = 'requested') AS waiting,
         (SELECT COALESCE(SUM(amount_cents), 0) FROM ${this.t('referral_payouts')}
           WHERE status = 'paid' AND decided_at >= date_trunc('month', $1::timestamptz, 'America/Sao_Paulo')) AS paid_month,
         (SELECT COUNT(*) FROM ${this.t('referral_payouts')}
           WHERE status = 'paid' AND decided_at >= date_trunc('month', $1::timestamptz, 'America/Sao_Paulo')) AS paid_month_count,
         (SELECT COALESCE(SUM(amount_cents - reversed_cents), 0) FROM ${this.t('referral_commissions')}
           WHERE available_at > $1) AS pending`,
      [now],
    );
    return {
      waitingCount: Number(row.waiting_count),
      waitingCents: Number(row.waiting),
      paidThisMonthCents: Number(row.paid_month),
      paidThisMonthCount: Number(row.paid_month_count),
      pendingReleaseCents: Number(row.pending),
    };
  }

  async payoutsSharingDocument(
    payouts: Array<{
      id: string;
      referrerUserId: string;
      pixDocument: string | null;
    }>,
  ) {
    if (payouts.length === 0) return [];
    const digits = (column: string) =>
      `regexp_replace(upper(${column}), '[^0-9A-Z]', '', 'g')`;
    // Every workspace a person owns counts; being a member of someone else's does not.
    const companiesOf = (alias: string, userId: string) =>
      `${this.t('tenants')} ${alias}_workspace
         JOIN ${this.t('nfse_companies')} ${alias}
           ON ${alias}.tenant_id = ${alias}_workspace.id AND ${alias}.deleted_at IS NULL
          AND ${ownedWorkspaceSql(`${alias}_workspace`, { id: 'id', owner: 'owner_user_id' }, userId)}`;
    const rows = await this.query<{ id: string }>(
      `SELECT q.id
         FROM unnest($1::uuid[], $2::uuid[], $3::text[]) AS q(id, referrer, pix_document)
        WHERE EXISTS (
          SELECT 1 FROM ${this.t('referrals')} r
           CROSS JOIN ${companiesOf('c', 'r.referred_user_id')}
           WHERE r.referrer_user_id = q.referrer
             AND (${digits('c.tax_id')} = q.pix_document
                  OR EXISTS (SELECT 1 FROM ${companiesOf('mine', 'q.referrer')}
                              WHERE ${digits('mine.tax_id')} = ${digits('c.tax_id')})))`,
      [
        payouts.map((p) => p.id),
        payouts.map((p) => p.referrerUserId),
        payouts.map((p) => p.pixDocument),
      ],
    );
    return rows.map((row) => row.id);
  }
}
