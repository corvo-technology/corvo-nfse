import { UnauthorizedException } from '@nestjs/common';
import type { AuthSession } from '../domain/auth-session';
import { CookieSessionService } from './cookie-session.service';

const session = { id: 's1', activeTenantId: 't1' } as AuthSession;

function build(opts: { switched: boolean; active: AuthSession | null }) {
  const sessions = {
    setActiveTenantIfOpen: jest.fn().mockResolvedValue(opts.switched),
    findActiveById: jest.fn().mockResolvedValue(opts.active),
    revokeById: jest.fn().mockResolvedValue(undefined),
    update: jest.fn(),
    save: jest.fn(),
  };
  return {
    sessions,
    service: new CookieSessionService(sessions as never, {} as never),
  };
}

describe('CookieSessionService', () => {
  it('switches the tenant with one conditional update, never a full save', async () => {
    const updated = { ...session, activeTenantId: 't2' } as AuthSession;
    const { service, sessions } = build({ switched: true, active: updated });
    await expect(service.switchTenant(session, 't2')).resolves.toBe(updated);
    expect(sessions.setActiveTenantIfOpen).toHaveBeenCalledWith('s1', 't2');
    expect(sessions.update).not.toHaveBeenCalled();
    expect(sessions.save).not.toHaveBeenCalled();
  });

  it('answers 401 when the session was revoked meanwhile', async () => {
    const { service, sessions } = build({ switched: false, active: null });
    await expect(service.switchTenant(session, 't2')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(sessions.findActiveById).not.toHaveBeenCalled();
  });

  it('answers 401 when the session ended right after the update', async () => {
    const { service } = build({ switched: true, active: null });
    await expect(service.switchTenant(session, 't2')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('revokes by id without rewriting the row', async () => {
    const { service, sessions } = build({ switched: true, active: session });
    await service.revokeSession('s1');
    expect(sessions.revokeById).toHaveBeenCalledWith('s1');
    expect(sessions.update).not.toHaveBeenCalled();
  });
});
