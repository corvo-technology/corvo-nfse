import { AuthIdentityProvider } from './auth-identity';

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  emailVerifiedAt: Date | null;
  primaryIdentityType: AuthIdentityProvider | null;
  lastLoginAt?: Date | null;
  /** Gets the weekly summary e-mail. Missing means on. */
  weeklySummaryEnabled?: boolean;
  /** Set while the account waits to be erased. */
  deletionScheduledAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};
