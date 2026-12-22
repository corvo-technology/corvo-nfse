import { UnauthorizedException } from '@nestjs/common';
import type { AuthContext } from '../auth-context';
import type { AuthSession } from '../domain/auth-session';
import {
  TenantAccessDeniedError,
  TenantMembershipNotFoundError,
} from '../domain/errors';
import type { AuthContextService } from './auth-context.service';
import type { CookieSessionService } from './cookie-session.service';

/**
 * For the routes about the session itself: identifies it, with no permission at all. The person's
 * own id stands for the workspace, so nothing of another one is in reach.
 */
export function sessionOnlyContext(session: AuthSession): AuthContext {
  return {
    principalType: 'tenant_member',
    authUserId: session.authUserId,
    productKey: 'corvo',
    userId: session.authUserId,
    tenantId: session.authUserId,
    activeTenantId: session.authUserId,
    role: 'developer',
    contextType: 'tenant',
    platformRole: null,
    platformPermissions: [],
    permissions: [],
    isPlatformAdmin: false,
    membershipStatus: 'active',
    sessionId: session.id,
  };
}

export type SessionContext = {
  context: AuthContext;
  /** The session as it is now: moved when its workspace stopped being available. */
  session: AuthSession;
  moved: boolean;
};

/**
 * The context of a dashboard session. When the person lost access to the workspace the session was
 * in, the session moves to their own one, or else to the first they belong to; with none left it
 * counts as signed out. Only for the session's own workspace: one asked for by a route, an API key
 * or an MCP connection is still refused.
 */
export async function resolveSessionContext(
  contexts: AuthContextService,
  sessions: CookieSessionService,
  session: AuthSession,
): Promise<SessionContext> {
  const build = (tenantId?: string) =>
    contexts.buildForAuthUser(session.authUserId, 'corvo', tenantId);
  try {
    try {
      const context = await build(session.activeTenantId ?? undefined);
      return { context, session, moved: false };
    } catch (error) {
      if (
        !session.activeTenantId ||
        !(error instanceof TenantAccessDeniedError)
      )
        throw error;
    }
    const context = await build();
    return {
      context,
      session: await sessions.switchTenant(session, context.tenantId),
      moved: true,
    };
  } catch (error) {
    if (!(error instanceof TenantMembershipNotFoundError)) throw error;
    throw new UnauthorizedException({
      code: 'SESSION_REQUIRED',
      message: 'This account has no workspace',
    });
  }
}
