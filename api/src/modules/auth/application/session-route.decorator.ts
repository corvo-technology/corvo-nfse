import { SetMetadata } from '@nestjs/common';

export const SESSION_ROUTE_KEY = 'isSessionRoute';

/**
 * A route about the session itself (read it, switch workspace, sign out): it needs a valid session
 * and CSRF like any other, but not a workspace the person can still open. The handler resolves
 * whatever workspace it needs.
 */
export function SessionRoute() {
  return SetMetadata(SESSION_ROUTE_KEY, true);
}
