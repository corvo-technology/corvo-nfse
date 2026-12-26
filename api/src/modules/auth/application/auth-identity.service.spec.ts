import { ForbiddenException } from '@nestjs/common';
import { AuthIdentityService } from './auth-identity.service';

function build() {
  const identities = {
    findByProviderAndEmail: jest.fn().mockResolvedValue(null),
    save: jest.fn(async (value: unknown) => value),
  };
  const authUserService = {
    findByEmail: jest.fn().mockResolvedValue(null),
    createUser: jest.fn(async (input: { email: string; name: string }) => ({
      id: 'u1',
      ...input,
    })),
    setPrimaryIdentity: jest.fn(),
  };
  const signupPolicy = {
    assertMayRegister: jest.fn().mockResolvedValue(undefined),
  };
  return {
    service: new AuthIdentityService(
      identities as never,
      authUserService as never,
      signupPolicy as never,
    ),
    authUserService,
    identities,
    signupPolicy,
  };
}

describe('AuthIdentityService.findOrCreateUserByMagicLink', () => {
  it('does not invent a name from the e-mail: the person is asked in onboarding', async () => {
    const { service, authUserService, identities } = build();
    const { isNew } = await service.findOrCreateUserByMagicLink(
      'maria99@example.com',
    );
    expect(isNew).toBe(true);
    expect(authUserService.createUser).toHaveBeenCalledWith({
      email: 'maria99@example.com',
      name: '',
    });
    expect(identities.save).toHaveBeenCalledTimes(1);
  });
});

describe('AuthIdentityService signup policy', () => {
  const refusal = new ForbiddenException({ code: 'SIGNUP_DISABLED' });

  it('creates nothing for a new e-mail the policy refuses (e-mail code)', async () => {
    const { service, authUserService, identities, signupPolicy } = build();
    signupPolicy.assertMayRegister.mockRejectedValue(refusal);
    await expect(
      service.findOrCreateUserByMagicLink('stranger@example.com'),
    ).rejects.toBe(refusal);
    expect(signupPolicy.assertMayRegister).toHaveBeenCalledWith(
      'stranger@example.com',
    );
    expect(authUserService.createUser).not.toHaveBeenCalled();
    expect(identities.save).not.toHaveBeenCalled();
  });

  it('creates nothing for a new e-mail the policy refuses (social sign-in)', async () => {
    const { service, authUserService, identities, signupPolicy } = build();
    (identities as Record<string, jest.Mock>).findByProviderAndProviderUserId =
      jest.fn().mockResolvedValue(null);
    signupPolicy.assertMayRegister.mockRejectedValue(refusal);
    await expect(
      service.findOrCreateUserByOAuth({
        email: 'stranger@example.com',
        name: 'S',
        provider: 'google',
        providerUserId: 'g1',
        avatarUrl: null,
      }),
    ).rejects.toBe(refusal);
    expect(authUserService.createUser).not.toHaveBeenCalled();
    expect(identities.save).not.toHaveBeenCalled();
  });

  it('never asks the policy for an existing account', async () => {
    const { service, authUserService, signupPolicy } = build();
    authUserService.findByEmail.mockResolvedValue({
      id: 'u9',
      email: 'maria@example.com',
      name: 'Maria',
    });
    await service.findOrCreateUserByMagicLink('maria@example.com');
    expect(signupPolicy.assertMayRegister).not.toHaveBeenCalled();
  });
});
