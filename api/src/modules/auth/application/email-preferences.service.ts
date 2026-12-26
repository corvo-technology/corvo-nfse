import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { AuthConfig } from '@/infra/config/configuration.types';
import { AuthUserService } from './auth-user.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Which e-mails a person wants. Today: the weekly summary. The "stop receiving" link in that
 * e-mail carries a signed token (the user id plus an HMAC), so it works without login. It has no
 * expiry on purpose: an old e-mail must still be able to opt out. All it can do is turn the
 * summary off for that one person.
 */
@Injectable()
export class EmailPreferencesService {
  constructor(
    private readonly config: ConfigService,
    private readonly users: AuthUserService,
  ) {}

  private sign(userId: string): string {
    const secret = this.config.getOrThrow<AuthConfig>('auth').csrfSigningSecret;
    return createHmac('sha256', secret)
      .update(`weekly-summary-unsubscribe:${userId}`)
      .digest('base64url');
  }

  /** The token that goes in the e-mail's unsubscribe links. */
  unsubscribeToken(userId: string): string {
    return `${userId}.${this.sign(userId)}`;
  }

  /** The user the token was made for, or null when it is malformed or was changed. */
  verifyUnsubscribeToken(token: string | undefined | null): string | null {
    if (!token) return null;
    const [userId, signature, extra] = token.split('.');
    if (!userId || !signature || extra !== undefined || !UUID.test(userId))
      return null;
    const expected = Buffer.from(this.sign(userId));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return null;
    return userId;
  }

  /** Turns it back on for the token's owner (the "undo" on the confirmation page). */
  async resubscribeWeekly(token: string | undefined | null): Promise<boolean> {
    const userId = this.verifyUnsubscribeToken(token);
    if (!userId) return false;
    await this.users.setWeeklySummary(userId, true);
    return true;
  }

  /** Turns the weekly summary off for the token's owner. False when the token is not valid. */
  async unsubscribeWeekly(token: string | undefined | null): Promise<boolean> {
    const userId = this.verifyUnsubscribeToken(token);
    if (!userId) return false;
    await this.users.setWeeklySummary(userId, false);
    return true;
  }
}
