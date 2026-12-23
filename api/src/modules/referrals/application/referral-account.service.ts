import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { runWithAuthUser } from '@/infra/persistence/typeorm/tenant-context.storage';
import { SecretsCipherService } from '@/infra/shared/secrets-cipher.service';
import { OtpChallengeService } from '@/modules/security/otp/application/otp-challenge.service';
import { OtpFlowService } from '@/modules/security/otp/application/otp-flow.service';
import {
  OtpDeliveryUnavailableError,
  OtpIssueCooldownError,
  OtpIssueRateLimitError,
} from '@/modules/security/otp/domain/otp-errors';
import type { OtpScopeInput } from '@/modules/security/otp/domain/otp.types';
import { referredDisplayName } from '../domain/display-name';
import { maskPixKey, normalizePixKey } from '../domain/pix-key';
import { newReferralCode } from '../domain/referral-code';
import {
  ReferralRepository,
  type Payout,
  type PayoutStatus,
  type ReferralParticipant,
} from '../domain/referral.repository';
import { ReferralRulesService } from './referral-rules.service';

const LIST_LIMIT = 200;

export type CommissionStatus =
  'pending' | 'available' | 'in_payout' | 'received' | 'cancelled';

export interface PayoutRequest {
  idempotencyKey: string;
  pixKey?: string;
  challengeId?: string;
  code?: string;
  /** Re-accepts the terms with the request; only used while the program is off. */
  termsVersion?: string;
  /** Asks for the e-mailed code even for the saved key (connected assistants). */
  requireCode?: boolean;
}

export interface PayoutView {
  id: string;
  amountCents: number;
  pixKeyMask: string;
  status: PayoutStatus;
  rejectReason: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

const toPayout = (payout: Payout): PayoutView => ({
  id: payout.id,
  amountCents: payout.amountCents,
  pixKeyMask: payout.pixKeyMask,
  status: payout.status,
  rejectReason: payout.rejectReason,
  requestedAt: payout.requestedAt.toISOString(),
  decidedAt: payout.decidedAt?.toISOString() ?? null,
});

const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });

/**
 * What a signed-in person does with their own referrals. Reads run scoped to the person, so the
 * database itself refuses anyone else's rows; writes go through the system context.
 */
@Injectable()
export class ReferralAccountService {
  constructor(
    private readonly repository: ReferralRepository,
    private readonly rules: ReferralRulesService,
    private readonly cipher: SecretsCipherService,
    private readonly otp: OtpFlowService,
    private readonly challenges: OtpChallengeService,
  ) {}

  async summary(userId: string, now = new Date()) {
    const rules = this.rules.current();
    return runWithAuthUser(userId, async () => {
      const participant = await this.repository.participant(userId);
      const accepted = participant?.termsVersion === rules.termsVersion;
      const balance = await this.repository.balance(userId, now);
      const counts = await this.repository.counts(userId);
      return {
        rules,
        participant: participant !== null,
        termsAccepted: accepted,
        // The link only shows once the version in force was accepted.
        code: rules.enabled && accepted ? participant.code : null,
        pixKeyMask: participant?.pixKeyMask ?? null,
        balance,
        ...counts,
      };
    });
  }

  /** "Copy my link": records the acceptance of the version in force and gives the code. Idempotent. */
  async acceptAndGetCode(
    userId: string,
    termsVersion: string,
  ): Promise<{ code: string }> {
    const rules = this.rules.current();
    if (!rules.enabled)
      throw conflict(
        'REFERRAL_PROGRAM_DISABLED',
        'The referral program is not accepting new links',
      );
    this.assertCurrentVersion(termsVersion);
    return this.repository.write(async () => {
      await this.repository.lockPerson(userId);
      const existing = await this.repository.participant(userId);
      if (existing) {
        if (existing.termsVersion !== termsVersion)
          await this.repository.recordAcceptance(userId, termsVersion);
        return { code: existing.code };
      }
      const code = newReferralCode();
      await this.repository.createParticipant(userId, code, termsVersion);
      return { code };
    });
  }

  referred(userId: string) {
    return runWithAuthUser(userId, async () => {
      const rows = await this.repository.referredBy(userId, LIST_LIMIT);
      return rows.map((row) => ({
        id: row.id,
        name: referredDisplayName(row.name),
        signedUpAt: row.signedUpAt.toISOString(),
        status: row.firstPaymentAt ? 'paying' : 'registered',
        commissionCents: row.commissionCents,
      }));
    });
  }

  commissions(userId: string, now = new Date()) {
    return runWithAuthUser(userId, async () => {
      const rows = await this.repository.commissionsBy(userId, LIST_LIMIT);
      return rows.map((row) => {
        const status: CommissionStatus =
          row.reversedCents >= row.amountCents
            ? 'cancelled'
            : row.payoutStatus === 'paid'
              ? 'received'
              : row.payoutStatus === 'requested'
                ? 'in_payout'
                : row.availableAt > now
                  ? 'pending'
                  : 'available';
        return {
          id: row.id,
          name: referredDisplayName(row.referredName),
          kind: row.kind,
          paidAt: row.paidAt.toISOString(),
          availableAt: row.availableAt.toISOString(),
          amountCents:
            status === 'cancelled'
              ? row.amountCents
              : row.amountCents - row.reversedCents,
          status,
        };
      });
    });
  }

  payouts(userId: string): Promise<PayoutView[]> {
    return runWithAuthUser(userId, async () =>
      (await this.repository.payoutsBy(userId, LIST_LIMIT)).map(toPayout),
    );
  }

  /** E-mails the code that confirms a new or changed Pix key. It only works for that key. */
  async sendPixKeyCode(
    user: { id: string; email: string },
    pixKey: string,
    requestIp?: string,
  ) {
    const key = this.validPixKey(pixKey);
    await this.payoutParticipant(user.id);
    try {
      const issued = await this.otp.request({
        ...this.otpScope(user, key),
        requestIp,
        pixKeyMask: maskPixKey(key),
      });
      return {
        challengeId: issued.challengeId,
        expiresAt: new Date(issued.expiresAt).toISOString(),
        resendAvailableAt: new Date(issued.resendAvailableAt).toISOString(),
      };
    } catch (error) {
      if (
        error instanceof OtpIssueCooldownError ||
        error instanceof OtpIssueRateLimitError ||
        error instanceof OtpDeliveryUnavailableError
      )
        throw new HttpException(
          { code: error.code, message: 'Try requesting a code again later' },
          error.statusCode,
        );
      throw error;
    }
  }

  /** Asks for the whole available balance. A person makes the Pix by hand later. */
  async requestPayout(
    user: { id: string; email: string },
    request: PayoutRequest,
    now = new Date(),
  ): Promise<PayoutView> {
    const { idempotencyKey } = request;
    if (!idempotencyKey || idempotencyKey.length > 200)
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_INVALID',
        message: 'Idempotency-Key must contain 1 to 200 characters',
      });
    const replay = await this.repository.write(() =>
      this.repository.payoutByKey(user.id, idempotencyKey),
    );
    if (replay) return toPayout(replay);

    const rules = this.rules.current();
    // With the program on, the acceptance happens when the link is copied. With it off there is
    // no link to copy, so the payout itself records it: what was earned stays withdrawable.
    const acceptHere =
      !rules.enabled && request.termsVersion === rules.termsVersion;
    const participant = await this.payoutParticipant(user.id, acceptHere);
    // Checked again under the lock; this one spares the e-mailed code when the answer is no.
    await this.repository.write(() => this.assertCanWithdraw(user.id, now));

    const { key, stored } = this.payoutKey(participant, request.pixKey);
    if (key !== stored || request.requireCode)
      await this.confirmPixKey(user, key, request);

    const encrypted = this.cipher.encrypt(key);
    const mask = maskPixKey(key);
    return this.repository.write(async () => {
      await this.repository.lockPerson(user.id);
      const again = await this.repository.payoutByKey(user.id, idempotencyKey);
      if (again) return toPayout(again);
      const amountCents = await this.assertCanWithdraw(user.id, now);
      if (acceptHere && participant.termsVersion !== rules.termsVersion)
        await this.repository.recordAcceptance(user.id, rules.termsVersion);
      const payout = await this.repository.createPayout({
        userId: user.id,
        amountCents,
        pixKeyEnc: encrypted,
        pixKeyMask: mask,
        idempotencyKey,
        now,
      });
      await this.repository.savePixKey(user.id, encrypted, mask);
      return toPayout(payout);
    });
  }

  /** What `requestPayout` would withdraw and to which key, without asking for it. */
  async previewPayout(userId: string, pixKey?: string, now = new Date()) {
    const participant = await this.payoutParticipant(userId);
    const amountCents = await this.repository.write(() =>
      this.assertCanWithdraw(userId, now),
    );
    const { key } = this.payoutKey(participant, pixKey);
    return { amountCents, pixKeyMask: maskPixKey(key) };
  }

  /** The key asked for or else the saved one. */
  private payoutKey(participant: ReferralParticipant, pixKey?: string) {
    const stored = participant.pixKeyEnc
      ? this.cipher.decrypt(participant.pixKeyEnc)
      : null;
    const key = pixKey ? this.validPixKey(pixKey) : stored;
    if (!key)
      throw new BadRequestException({
        code: 'REFERRAL_PIX_KEY_REQUIRED',
        message: 'Inform the Pix key',
      });
    return { key, stored };
  }

  private async confirmPixKey(
    user: { id: string; email: string },
    key: string,
    request: PayoutRequest,
  ): Promise<void> {
    if (!request.challengeId || !request.code)
      throw new BadRequestException({
        code: 'REFERRAL_CODE_REQUIRED',
        message: 'Confirm the new Pix key with the code sent by e-mail',
      });
    const verification = await this.challenges.verify({
      ...this.otpScope(user, key),
      challengeId: request.challengeId,
      code: request.code,
    });
    if (!verification.valid)
      // Not 401: the session is fine, only the code is wrong.
      throw new BadRequestException({
        code: 'REFERRAL_CODE_INVALID',
        message: 'Invalid or expired verification code',
      });
  }

  private otpScope(
    user: { id: string; email: string },
    key: string,
  ): OtpScopeInput {
    return {
      audience: 'authenticated',
      productKey: 'corvo',
      channel: 'email',
      purpose: 'payment_authorization',
      subjectId: `referral:${user.id}`,
      target: user.email,
      contextId: createHash('sha256').update(key).digest('hex'),
    };
  }

  private validPixKey(input: string): string {
    const key = normalizePixKey(input);
    if (!key)
      throw new BadRequestException({
        code: 'REFERRAL_PIX_KEY_INVALID',
        message:
          'Invalid Pix key: use a CPF, CNPJ, e-mail, +55 phone or random key',
      });
    return key;
  }

  private assertCurrentVersion(version: string): void {
    if (version !== this.rules.current().termsVersion)
      throw conflict(
        'REFERRAL_TERMS_CHANGED',
        'The program terms changed: reload the page',
      );
  }

  private async payoutParticipant(
    userId: string,
    acceptingNow = false,
  ): Promise<ReferralParticipant> {
    const participant = await runWithAuthUser(userId, () =>
      this.repository.participant(userId),
    );
    const rules = this.rules.current();
    const accepted = participant?.termsVersion === rules.termsVersion;
    if (!participant || (!accepted && !acceptingNow && rules.enabled))
      throw conflict(
        'REFERRAL_TERMS_REQUIRED',
        'Accept the current program terms before asking for a payout',
      );
    return participant;
  }

  /** Returns what would be withdrawn: the whole available balance. */
  private async assertCanWithdraw(userId: string, now: Date): Promise<number> {
    const rules = this.rules.current();
    const balance = await this.repository.balance(userId, now);
    if (balance.hasOpenPayout)
      throw conflict(
        'REFERRAL_PAYOUT_OPEN',
        'There is already a payout waiting to be paid',
      );
    if (balance.availableCents < rules.minPayoutCents)
      throw conflict(
        'REFERRAL_BELOW_MINIMUM',
        'The available balance is below the minimum payout',
      );
    return balance.availableCents;
  }
}
