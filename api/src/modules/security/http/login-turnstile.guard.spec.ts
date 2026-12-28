import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { parseEnvConfig } from '@/infra/config/env.schema';
import { MagicLinkService } from '@/modules/auth/application/magic-link.service';
import { CookiePolicyService } from '@/modules/auth/application/cookie-policy.service';
import { MagicLinkController } from '@/modules/auth/http/magic-link.controller';
import { TurnstileVerificationService } from '../application/turnstile-verification.service';
import {
  LOGIN_TURNSTILE_TIMEOUT_MS,
  LoginTurnstileGuard,
} from './login-turnstile.guard';

const EMAIL = 'ana@example.com';
const solved = { success: true, action: 'login', hostname: 'app.example.com' };

const magicLink = { requestCode: jest.fn(), verifyCode: jest.fn() };
const fetchMock = jest.fn();
const originalFetch = global.fetch;
let warn: jest.SpyInstance;
let app: NestExpressApplication | undefined;

async function start(
  turnstile: Record<string, unknown> = {},
  nodeEnv = 'test',
) {
  const values: Record<string, unknown> = {
    app: { nodeEnv },
    turnstile: {
      loginEnabled: true,
      secretKey: 'secret',
      allowedHostnames: ['app.example.com'],
      developmentBypassEnabled: false,
      ...turnstile,
    },
  };
  const module = await Test.createTestingModule({
    controllers: [MagicLinkController],
    providers: [
      LoginTurnstileGuard,
      TurnstileVerificationService,
      {
        provide: ConfigService,
        useValue: { get: (key: string) => values[key] },
      },
      { provide: MagicLinkService, useValue: magicLink },
      { provide: CookiePolicyService, useValue: { set: jest.fn() } },
    ],
  }).compile();
  app = module.createNestApplication<NestExpressApplication>();
  await app.init();
}

const send = (token?: string) => {
  const call = request(app!.getHttpServer()).post('/auth/magic-link/request');
  if (token) void call.set('x-turnstile-token', token);
  return call.send({ email: EMAIL });
};
const cloudflare = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  magicLink.requestCode.mockReset().mockResolvedValue({ challengeId: 'c' });
  fetchMock.mockReset();
  global.fetch = fetchMock;
  warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  global.fetch = originalFetch;
  warn.mockRestore();
  await app?.close();
  app = undefined;
});

describe('login code with TURNSTILE_LOGIN_ENABLED=false', () => {
  it('asks for nothing and never calls Cloudflare', async () => {
    await start({ loginEnabled: false });
    await send().expect(200);
    await send('anything').expect(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('login code with TURNSTILE_LOGIN_ENABLED=true', () => {
  it('accepts a good token', async () => {
    await start();
    cloudflare(solved);
    await send('good').expect(200);
    expect(magicLink.requestCode).toHaveBeenCalledTimes(1);
  });

  it('refuses a request without a token', async () => {
    await start();
    const res = await send().expect(403);
    expect(res.body).toMatchObject({ code: 'HUMAN_VERIFICATION_REQUIRED' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(magicLink.requestCode).not.toHaveBeenCalled();
  });

  it.each([
    [
      'an invalid token',
      { success: false, 'error-codes': ['invalid-input-response'] },
    ],
    [
      'a used token',
      { success: false, 'error-codes': ['timeout-or-duplicate'] },
    ],
    ['a refusal without a reason', { success: false }],
    ['a bad request', { success: false, 'error-codes': ['bad-request'] }],
    ['another action', { ...solved, action: 'implementation_request' }],
    ['another hostname', { ...solved, hostname: 'other.example.net' }],
  ])('refuses %s', async (_name, answer) => {
    await start();
    cloudflare(answer);
    const res = await send('token').expect(403);
    expect(res.body).toMatchObject({ code: 'HUMAN_VERIFICATION_INVALID' });
    expect(magicLink.requestCode).not.toHaveBeenCalled();
  });

  it('refuses an oversized token without asking Cloudflare', async () => {
    await start();
    await send('x'.repeat(2049)).expect(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      'is unreachable',
      () => fetchMock.mockRejectedValue(new TypeError('down')),
    ],
    ['answers 500', () => cloudflare({}, 500)],
    ['answers nonsense', () => cloudflare({ hello: 'world' })],
    [
      'reports its own error',
      () => cloudflare({ success: false, 'error-codes': ['internal-error'] }),
    ],
  ])('lets the login go on when Cloudflare %s', async (_name, arrange) => {
    await start();
    arrange();
    await send('token').expect(200);
    expect(magicLink.requestCode).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'login_human_check_unavailable' }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(
      /ana@|127\.0\.0\.1|token/,
    );
  });

  it('stops waiting for a slow Cloudflare after the time limit', async () => {
    await start();
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    fetchMock.mockImplementation(
      (_url, init: { signal: AbortSignal }) =>
        new Promise((_, reject) =>
          init.signal.addEventListener('abort', () =>
            reject(new Error('aborted')),
          ),
        ),
    );
    await send('token').expect(200);
    expect(timeout).toHaveBeenCalledWith(LOGIN_TURNSTILE_TIMEOUT_MS);
    timeout.mockRestore();
  }, 10_000);

  it('does not guard the code check', async () => {
    await start();
    magicLink.verifyCode.mockResolvedValue({ isNewUser: false });
    await request(app!.getHttpServer())
      .post('/auth/magic-link/verify')
      .send({ email: EMAIL, challengeId: 'c', code: '123456' })
      .expect(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still asks for a token in development, unless the bypass is on', async () => {
    await start({}, 'development');
    await send().expect(403);
    await send('token').expect(200);
    await app!.close();
    await start({ developmentBypassEnabled: true }, 'development');
    await send().expect(200);
  });
});

describe('TURNSTILE_LOGIN_ENABLED configuration', () => {
  const env = (extra: Record<string, string>) => () =>
    parseEnvConfig({ NODE_ENV: 'test', ...extra });
  const keys = { TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET_KEY: 'secret' };

  it('is off by default and needs nothing', () => {
    expect(env({})().TURNSTILE_LOGIN_ENABLED).toBe(false);
  });

  it.each(['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'] as const)(
    'does not start without %s',
    (missing) => {
      const rest = { ...keys, [missing]: undefined };
      expect(
        env({
          TURNSTILE_LOGIN_ENABLED: 'true',
          ...(rest as Record<string, string>),
        }),
      ).toThrow(`${missing} is required when TURNSTILE_LOGIN_ENABLED=true`);
    },
  );

  it('in production, needs a hostname other than localhost', () => {
    const production = (hostnames: string) => () => {
      try {
        env({
          NODE_ENV: 'production',
          TURNSTILE_LOGIN_ENABLED: 'true',
          TURNSTILE_ALLOWED_HOSTNAMES: hostnames,
          // Without these the schema stops before its cross-field rules.
          DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
          REDIS_URL: 'redis://localhost:6379',
          AUTH_JWT_SECRET: 'x'.repeat(32),
          AUTH_CSRF_SIGNING_SECRET: 'x'.repeat(32),
          ...keys,
        })();
      } catch (error) {
        // Other production settings are missing here; only the hostname matters.
        if (String(error).includes('TURNSTILE_ALLOWED_HOSTNAMES')) throw error;
      }
    };
    expect(production('localhost')).toThrow('TURNSTILE_ALLOWED_HOSTNAMES');
    expect(production('app.example.com')).not.toThrow();
  });

  it('starts with both keys', () => {
    expect(env({ TURNSTILE_LOGIN_ENABLED: 'true', ...keys })).not.toThrow();
  });
});
