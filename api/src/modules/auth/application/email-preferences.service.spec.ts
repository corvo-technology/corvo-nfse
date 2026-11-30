import { EmailPreferencesService } from './email-preferences.service';

const userId = '3f2b6c1e-8a4d-4c55-9b0e-1d2f3a4b5c6d';
const otherId = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

function build(secret = 'a-signing-secret-with-at-least-32-chars!!') {
  const users = { setWeeklySummary: jest.fn().mockResolvedValue(undefined) };
  const config = {
    getOrThrow: jest.fn().mockReturnValue({ csrfSigningSecret: secret }),
  };
  return {
    users,
    service: new EmailPreferencesService(config as never, users as never),
  };
}

describe('EmailPreferencesService unsubscribe token', () => {
  it('a valid token turns the weekly summary off for its owner only', async () => {
    const { service, users } = build();
    const token = service.unsubscribeToken(userId);
    expect(service.verifyUnsubscribeToken(token)).toBe(userId);
    expect(await service.unsubscribeWeekly(token)).toBe(true);
    expect(users.setWeeklySummary).toHaveBeenCalledWith(userId, false);
  });

  it('the same token can undo it, and a bad one cannot', async () => {
    const { service, users } = build();
    expect(
      await service.resubscribeWeekly(service.unsubscribeToken(userId)),
    ).toBe(true);
    expect(users.setWeeklySummary).toHaveBeenCalledWith(userId, true);
    users.setWeeklySummary.mockClear();
    expect(await service.resubscribeWeekly(`${otherId}.bad`)).toBe(false);
    expect(users.setWeeklySummary).not.toHaveBeenCalled();
  });

  it('a tampered token changes nothing', async () => {
    const { service, users } = build();
    const token = service.unsubscribeToken(userId);
    const signature = token.split('.')[1];
    for (const bad of [
      `${otherId}.${signature}`,
      `${userId}.${signature.slice(0, -2)}AA`,
      `${userId}.`,
      userId,
      `${token}.extra`,
      'not-a-uuid.abc',
      '',
    ]) {
      expect(service.verifyUnsubscribeToken(bad)).toBeNull();
      expect(await service.unsubscribeWeekly(bad)).toBe(false);
    }
    expect(await service.unsubscribeWeekly(undefined)).toBe(false);
    expect(users.setWeeklySummary).not.toHaveBeenCalled();
  });

  it('a token signed with another secret is refused', () => {
    const token = build(
      'another-signing-secret-with-32-chars!!!',
    ).service.unsubscribeToken(userId);
    expect(build().service.verifyUnsubscribeToken(token)).toBeNull();
  });

  it('does not work as a different kind of token (the secret is shared, the purpose is not)', () => {
    const { service } = build();
    expect(service.unsubscribeToken(userId)).not.toBe(
      service.unsubscribeToken(otherId),
    );
  });
});
