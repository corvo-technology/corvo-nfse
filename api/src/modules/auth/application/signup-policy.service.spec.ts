import {
  SignupPolicyService,
  parseSignupAllowlist,
} from './signup-policy.service';

function build(env: Record<string, string | undefined>, invited = false) {
  const invitations = {
    hasOpenInvitationForEmail: jest.fn().mockResolvedValue(invited),
  };
  const service = new SignupPolicyService(
    { get: (key: string) => env[key] } as never,
    invitations as never,
  );
  return { service, invitations };
}

const refused = { status: 403, response: { code: 'SIGNUP_DISABLED' } };

describe('SignupPolicyService', () => {
  it('is open in the cloud when nothing is configured', async () => {
    const { service, invitations } = build({ DEPLOYMENT_MODE: 'cloud' });
    expect(service.mode()).toBe('open');
    await expect(
      service.assertMayRegister('new@x.com'),
    ).resolves.toBeUndefined();
    expect(invitations.hasOpenInvitationForEmail).not.toHaveBeenCalled();
  });

  it('is closed on a self-hosted instance when nothing is configured', async () => {
    const { service } = build({ DEPLOYMENT_MODE: 'self_hosted' });
    expect(service.mode()).toBe('closed');
    await expect(service.assertMayRegister('new@x.com')).rejects.toMatchObject(
      refused,
    );
  });

  it('closed lets in a platform admin (the first admin of a fresh instance)', async () => {
    const { service } = build({
      AUTH_SIGNUP_MODE: 'closed',
      PLATFORM_ADMIN_EMAILS: 'Boss@X.com, other@x.com',
    });
    await expect(
      service.assertMayRegister(' boss@x.com '),
    ).resolves.toBeUndefined();
  });

  it('closed lets in an e-mail with an open invitation, and no one else', async () => {
    const invited = build({ AUTH_SIGNUP_MODE: 'closed' }, true);
    await expect(
      invited.service.assertMayRegister('Maria@X.com'),
    ).resolves.toBeUndefined();
    expect(invited.invitations.hasOpenInvitationForEmail).toHaveBeenCalledWith(
      'maria@x.com',
      expect.any(Date),
    );
    const stranger = build({ AUTH_SIGNUP_MODE: 'closed' }, false);
    await expect(
      stranger.service.assertMayRegister('maria@x.com'),
    ).rejects.toMatchObject(refused);
  });

  it('closed ignores the allowlist', async () => {
    const { service } = build({
      AUTH_SIGNUP_MODE: 'closed',
      AUTH_SIGNUP_ALLOWLIST: 'maria@x.com',
    });
    await expect(
      service.assertMayRegister('maria@x.com'),
    ).rejects.toMatchObject(refused);
  });

  it('allowlist accepts a listed e-mail or a listed domain, nothing else', async () => {
    const { service } = build({
      AUTH_SIGNUP_MODE: 'allowlist',
      AUTH_SIGNUP_ALLOWLIST: 'Maria@x.com, @empresa.com.br',
    });
    await expect(
      service.assertMayRegister('maria@x.com'),
    ).resolves.toBeUndefined();
    await expect(
      service.assertMayRegister('joao@EMPRESA.com.br'),
    ).resolves.toBeUndefined();
    for (const email of [
      'joao@x.com',
      'joao@sub.empresa.com.br',
      'joao@fakeempresa.com.br',
    ])
      await expect(service.assertMayRegister(email)).rejects.toMatchObject(
        refused,
      );
  });

  it('allowlist with an empty list lets in nobody but admins and invited people', async () => {
    const { service } = build({ AUTH_SIGNUP_MODE: 'allowlist' });
    await expect(service.assertMayRegister('a@x.com')).rejects.toMatchObject(
      refused,
    );
  });

  it('parses the allowlist', () => {
    expect(parseSignupAllowlist(' A@x.com,, @Y.com ')).toEqual([
      'a@x.com',
      '@y.com',
    ]);
    expect(parseSignupAllowlist(undefined)).toEqual([]);
  });
});
