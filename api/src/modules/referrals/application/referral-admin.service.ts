import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import {
  CursorPage,
  encodeCursor,
  invalidCursor,
  normalizeLimit,
  type CursorQuery,
} from '@/shared/http/pagination';
import { cursorScope, readKeysetCursor } from '@/shared/http/keyset-pagination';
import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';
import { pixKeyDocument } from '../domain/pix-key';
import { ReferralAdminAudit } from '../domain/referral-admin-audit';
import {
  ReferralRepository,
  type AdminPayout,
} from '../domain/referral.repository';
import { ReferralRulesService } from './referral-rules.service';

const HISTORY_LIMIT = 200;
const COMMISSIONS_PAGE = 200;
const COMMISSIONS_SCOPE = 'referral-commissions';

const notFound = () =>
  new NotFoundException({
    code: 'RESOURCE_NOT_FOUND',
    message: 'Resource not found',
  });

const ownPayout = () =>
  new ForbiddenException({
    code: 'REFERRAL_OWN_PAYOUT',
    message: 'Another administrator has to handle your own payout',
  });

const decided = () =>
  new ConflictException({
    code: 'REFERRAL_PAYOUT_DECIDED',
    message: 'This payout was already paid or refused',
  });

const negativeBalance = () =>
  new ConflictException({
    code: 'REFERRAL_PAYOUT_NEGATIVE_BALANCE',
    message:
      'A refund after this request left a negative balance: refuse it so the person can ask again',
  });

const toView = (payout: AdminPayout) => ({
  id: payout.id,
  userId: payout.referrerUserId,
  name: payout.name || null,
  email: payout.email,
  payingReferrals: payout.payingReferrals,
  amountCents: payout.amountCents,
  pixKeyMask: payout.pixKeyMask,
  status: payout.status,
  rejectReason: payout.rejectReason,
  requestedAt: payout.requestedAt.toISOString(),
  decidedAt: payout.decidedAt?.toISOString() ?? null,
});

/**
 * The manual side of the program. No money moves here: the admin makes the Pix at the bank and
 * records it. Every change and every look at a whole Pix key is audited in the same transaction.
 */
@Injectable()
export class ReferralAdminService {
  constructor(
    private readonly repository: ReferralRepository,
    private readonly cipher: SecretsCipherService,
    private readonly audit: ReferralAdminAudit,
    private readonly rules: ReferralRulesService,
  ) {}

  overview(actor: PlatformAdminActor, now = new Date()) {
    return this.repository.write(async () => {
      const totals = await this.repository.adminTotals(now);
      const waiting = await this.repository.adminPayouts(true, HISTORY_LIMIT);
      const history = await this.repository.adminPayouts(false, HISTORY_LIMIT);
      const toPay: Array<
        ReturnType<typeof toView> & {
          refundedAfterRequest: boolean;
          own: boolean;
          sharedDocument: boolean;
        }
      > = [];
      const shared = new Set(
        await this.repository.payoutsSharingDocument(
          waiting.map((payout) => ({
            id: payout.id,
            referrerUserId: payout.referrerUserId,
            pixDocument: pixKeyDocument(this.cipher.decrypt(payout.pixKeyEnc)),
          })),
        ),
      );
      for (const payout of waiting) {
        const balance = await this.repository.balance(
          payout.referrerUserId,
          now,
        );
        toPay.push({
          ...toView(payout),
          // A refund that arrived after the request: paying it would leave a debt.
          refundedAfterRequest: balance.availableCents < 0,
          own: payout.referrerUserId === actor.authUserId,
          // Only a hint for the admin: no document leaves the database.
          sharedDocument: shared.has(payout.id),
        });
      }
      const { holdDays } = this.rules.current();
      return { ...totals, holdDays, toPay, history: history.map(toView) };
    });
  }

  /** The whole key, only to pay a waiting payout. */
  revealPixKey(actor: PlatformAdminActor, payoutId: string) {
    return this.repository.write(async () => {
      const payout = await this.repository.payout(payoutId);
      if (!payout) throw notFound();
      if (payout.referrerUserId === actor.authUserId) throw ownPayout();
      if (payout.status !== 'requested') throw decided();
      const pixKey = this.cipher.decrypt(payout.pixKeyEnc);
      await this.audit.record(actor, 'referral.pix_key_viewed', {
        userId: payout.referrerUserId,
        payload: { payoutId },
      });
      return { pixKey };
    });
  }

  markPaid(actor: PlatformAdminActor, payoutId: string) {
    return this.decide(actor, payoutId, 'paid', null);
  }

  /** The balance goes back to the person. */
  reject(actor: PlatformAdminActor, payoutId: string, reason: string) {
    return this.decide(actor, payoutId, 'rejected', reason);
  }

  async commissions(query: CursorQuery = {}) {
    const limit = Math.min(
      normalizeLimit(query.limit, COMMISSIONS_PAGE),
      COMMISSIONS_PAGE,
    );
    const cursor = readKeysetCursor(query.cursor, COMMISSIONS_SCOPE);
    if (cursor && !Number.isFinite(Date.parse(String(cursor.sort))))
      return invalidCursor();
    const rows = await this.repository.write(() =>
      this.repository.adminCommissions(
        limit + 1,
        cursor ? { paidAt: String(cursor.sort), id: cursor.id } : null,
      ),
    );
    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const last = page[page.length - 1];
    return new CursorPage(
      page.map(({ provider, paidAt, sortKey: _sortKey, ...row }) => ({
        ...row,
        method: provider === 'stripe' ? 'card' : 'pix',
        paidAt: paidAt.toISOString(),
      })),
      {
        limit,
        hasMore,
        nextCursor:
          hasMore && last
            ? encodeCursor({
                v: 1,
                scope: cursorScope(COMMISSIONS_SCOPE),
                sort: last.sortKey,
                id: last.id,
              })
            : null,
      },
    );
  }

  /** For a payment returned outside the providers' events (a Pix sent back by hand). */
  cancelCommission(actor: PlatformAdminActor, id: string, reason: string) {
    return this.repository.write(async () => {
      const owner = await this.repository.commissionOwner(id);
      if (!owner) throw notFound();
      if (owner === actor.authUserId) throw ownPayout();
      await this.repository.lockPerson(owner);
      const amountCents = await this.repository.cancelCommission(id, reason);
      if (amountCents === null)
        throw new ConflictException({
          code: 'REFERRAL_COMMISSION_CANCELLED',
          message: 'This commission was already cancelled',
        });
      await this.audit.record(actor, 'referral.commission_cancelled', {
        userId: owner,
        reason,
        payload: { commissionId: id, amountCents },
      });
      return { id };
    });
  }

  private decide(
    actor: PlatformAdminActor,
    payoutId: string,
    status: 'paid' | 'rejected',
    reason: string | null,
  ) {
    return this.repository.write(async () => {
      if (status === 'paid') await this.assertStillCovered(actor, payoutId);
      const payout = await this.repository.decidePayout(
        payoutId,
        status,
        reason,
        actor.authUserId,
      );
      if (!payout) {
        const found = await this.repository.payout(payoutId);
        if (!found) throw notFound();
        if (found.referrerUserId === actor.authUserId) throw ownPayout();
        throw decided();
      }
      await this.audit.record(
        actor,
        status === 'paid' ? 'referral.payout_paid' : 'referral.payout_rejected',
        {
          userId: payout.referrerUserId,
          reason,
          payload: { payoutId, amountCents: payout.amountCents },
        },
      );
      return { id: payoutId, status };
    });
  }

  /**
   * A refund after the request can leave the person owing: then it is not paid. The person's lock
   * is the one refunds take, so it holds until the decision is committed.
   */
  private async assertStillCovered(
    actor: PlatformAdminActor,
    payoutId: string,
  ): Promise<void> {
    const found = await this.repository.payout(payoutId);
    if (!found || found.referrerUserId === actor.authUserId) return;
    await this.repository.lockPerson(found.referrerUserId);
    const current = await this.repository.payout(payoutId);
    if (current?.status !== 'requested') return;
    const balance = await this.repository.balance(
      found.referrerUserId,
      // Never before the request: the request only took what was already released then.
      new Date(Math.max(Date.now(), current.requestedAt.getTime())),
    );
    if (balance.availableCents < 0) throw negativeBalance();
  }
}
