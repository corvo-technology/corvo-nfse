export type AuthSession = {
  id: string;
  authUserId: string;
  clientId: string;
  refreshTokenHash: string | null;
  kind: 'oauth_refresh' | 'web';
  sessionTokenHash: string | null;
  activeTenantId: string | null;
  revokedAt: Date | null;
  expiresAt: Date;
  /** Hard end of an OAuth grant, counted from the consent; a refresh never passes it. */
  absoluteExpiresAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};
