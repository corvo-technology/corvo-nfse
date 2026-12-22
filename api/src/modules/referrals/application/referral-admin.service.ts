import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import type { PlatformAdminActor } from '@/modules/platform-admin/platform-admin.guard';
import { ReferralAdminAudit } from '../domain/referral-admin-audit';
import {
  ReferralRepository,
  type AdminPayout,
} from '../domain/referral.repository';

const HISTORY_LIMIT = 200;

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
        }
      > = [];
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
        });
      }
      return { ...totals, toPay, history: history.map(toView) };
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

  commissions() {
    return this.repository.write(async () => {
      const rows = await this.repository.latestCommissions(HISTORY_LIMIT);
      return rows.map(({ provider, paidAt, ...row }) => ({
        ...row,
        method: provider === 'stripe' ? 'card' : 'pix',
        paidAt: paidAt.toISOString(),
      }));
    });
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
}
