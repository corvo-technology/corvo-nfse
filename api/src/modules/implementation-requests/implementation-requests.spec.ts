/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- queue mock calls and supertest bodies are untyped */
import type { INestApplication } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { EmailService } from '@/modules/email/application/email.service';
import { TurnstileVerificationService } from '@/modules/security/application/turnstile-verification.service';
import { HttpApiRateLimitGuard } from '@/shared/http/rate-limit.guard';
import { RedisRateLimiter } from '@/shared/http/redis-rate-limiter';
import { ResponseInterceptor } from '@/shared/http/response.interceptor';
import { createValidationPipe } from '@/shared/http/validation-pipe';
import { parseEnvConfig } from '@/infra/config/env.schema';
import { implementationRequestEmail } from './application/implementation-request-email';
import { ImplementationRequestService } from './application/implementation-request.service';
import { brazilianPhone } from './domain/brazilian-phone';
import { ImplementationRequestsController } from './http/implementation-requests.controller';

const PATH = '/public/implementation-requests';
const VALID = {
  name: 'Marina Exemplo',
  company: 'Padaria Fictícia Ltda',
  email: 'marina@example.com',
  whatsapp: '(11) 98765-4321',
  issues: ['nfse', 'nfce'],
  volume: 'up_to_500',
  server: 'unknown',
  turnstileToken: 'token',
};

const queue = { add: jest.fn() };
const turnstile = { verify: jest.fn() };
const env: Record<string, unknown> = {};
const hits = new Map<string, number>();
const limiter = {
  check: jest.fn((key: string, { max }: { max: number }) => {
    const count = (hits.get(key) ?? 0) + 1;
    hits.set(key, count);
    return Promise.resolve({
      allowed: count <= max,
      remaining: Math.max(0, max - count),
      resetAt: Date.now() + 60_000,
    });
  }),
};

let app: INestApplication;
const post = (body: object) =>
  request(app.getHttpServer()).post(PATH).send(body);

beforeAll(async () => {
  const config = { get: (key: string) => env[key] };
  const moduleRef = await Test.createTestingModule({
    controllers: [ImplementationRequestsController],
    providers: [
      ImplementationRequestService,
      { provide: ConfigService, useValue: config },
      { provide: TurnstileVerificationService, useValue: turnstile },
      {
        provide: EmailService,
        useFactory: () => new EmailService(queue as never, config as never),
      },
      { provide: RedisRateLimiter, useValue: limiter },
      Reflector,
      { provide: APP_GUARD, useClass: HttpApiRateLimitGuard },
      { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    ],
  }).compile();
  app = moduleRef.createNestApplication();
  app.useGlobalPipes(createValidationPipe());
  await app.init();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  hits.clear();
  env.IMPLEMENTATION_REQUEST_EMAIL = 'team@example.com';
  queue.add.mockReset().mockResolvedValue({ id: '1' });
  turnstile.verify.mockReset().mockResolvedValue({ success: true });
});

describe('POST /public/implementation-requests', () => {
  it('queues the e-mail to the team, with retries and the person as Reply-To', async () => {
    const response = await post(VALID).expect(202);
    expect(response.body).toEqual({ data: { received: true } });
    expect(queue.add).toHaveBeenCalledTimes(1);
    const [name, job, data, options] = queue.add.mock.calls[0];
    expect([name, job]).toEqual(['email', 'implementation-request']);
    expect(data).toMatchObject({
      kind: 'notice',
      to: 'team@example.com',
      email: {
        replyTo: 'marina@example.com',
        subject: 'Pedido de implantação: Padaria Fictícia Ltda',
      },
    });
    expect(data.email.text).toContain('WhatsApp: (11) 98765-4321');
    expect(data.email.text).toContain('Emitem: Serviço, Cupom');
    expect(data.email.text).toContain('Já têm servidor: Não sei');
    expect(options).toMatchObject({ attempts: 8, removeOnComplete: true });
  });

  it('accepts only the required fields, and empty optional ones', async () => {
    const { name, company, email, issues, turnstileToken } = VALID;
    await post({
      name,
      company,
      email,
      issues,
      turnstileToken,
      whatsapp: ' ',
    }).expect(202);
    expect(queue.add.mock.calls[0][2].email.text).toContain(
      'WhatsApp: Não informado',
    );
  });

  it.each([
    ['name', { name: '  ' }],
    ['name', { name: 'a'.repeat(101) }],
    ['name', { name: 'Ana\r\nBcc: x@example.com' }],
    ['company', { company: 'a'.repeat(121) }],
    ['company', { company: 'Loja\nSubject: outro' }],
    ['company', { company: 'Loja\u2028Outra' }],
    ['email', { email: 'marina' }],
    ['email', { email: '"a,b"@example.com' }],
    ['email', { email: 'a@example.com,b@example.com' }],
    ['whatsapp', { whatsapp: '12345' }],
    ['whatsapp', { whatsapp: '+1 415 555 0100' }],
    ['issues', { issues: [] }],
    ['issues', { issues: ['nfse', 'nfse'] }],
    ['issues', { issues: ['cte'] }],
    ['issues', { issues: 'nfse' }],
    ['volume', { volume: 'many' }],
    ['server', { server: 'maybe' }],
    ['extra', { extra: 'x' }],
  ])('rejects a bad %s and queues nothing', async (field, override) => {
    const response = await post({ ...VALID, ...override }).expect(400);
    expect(JSON.stringify(response.body)).toContain(field);
    expect(queue.add).not.toHaveBeenCalled();
    expect(turnstile.verify).not.toHaveBeenCalled();
  });

  it('refuses a robot: missing proof, failed proof or a proof for another action', async () => {
    const { turnstileToken: _token, ...without } = VALID;
    await post(without).expect(403);
    turnstile.verify.mockResolvedValueOnce({ success: false, errorCodes: [] });
    await post(VALID).expect(403);
    turnstile.verify.mockResolvedValueOnce({ success: true, action: 'login' });
    await post(VALID).expect(403);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('limits requests per IP', async () => {
    for (let i = 0; i < 5; i++) await post(VALID).expect(202);
    await post(VALID).expect(429);
    expect(queue.add).toHaveBeenCalledTimes(5);
  });

  it('answers 503 without the destination address', async () => {
    env.IMPLEMENTATION_REQUEST_EMAIL = '';
    const response = await post(VALID).expect(503);
    expect(response.body.code).toBe('IMPLEMENTATION_REQUEST_UNAVAILABLE');
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('answers 503, never success, when the queue fails', async () => {
    queue.add.mockRejectedValueOnce(new Error('redis down'));
    const response = await post(VALID).expect(503);
    expect(response.body.code).toBe('IMPLEMENTATION_REQUEST_UNAVAILABLE');
  });
});

describe('implementation request e-mail', () => {
  it('escapes every typed value in the HTML', () => {
    const evil = '<img src=x onerror="a()">&';
    const email = implementationRequestEmail({
      name: evil,
      company: evil,
      email: "a'b@example.com",
      issues: ['nfe'],
    });
    expect(email.html).not.toContain('<img src=x');
    expect(email.html).not.toContain("a'b@");
    expect(email.html).toContain(
      '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;',
    );
    expect(email.html).toContain('a&#39;b@example.com');
  });
});

describe('Brazilian phone', () => {
  it.each([
    ['11987654321', '11987654321'],
    ['+55 (11) 98765-4321', '11987654321'],
    ['(55) 99999-8888', '55999998888'],
    ['(14) 3322-1100', '1433221100'],
  ])('reads %s', (input, digits) => {
    expect(brazilianPhone(input)).toBe(digits);
  });

  it.each([
    '',
    '98765-4321',
    '(01) 98765-4321',
    '11887654321',
    'abc11987654321',
  ])('refuses %s', (input) => {
    expect(brazilianPhone(input)).toBeNull();
  });
});

describe('configuration', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
    AUTH_JWT_SECRET: 'x'.repeat(40),
    AUTH_CSRF_SIGNING_SECRET: 'x'.repeat(40),
    NODE_ENV: 'test',
  };
  const read = (value: string) =>
    parseEnvConfig({ ...base, IMPLEMENTATION_REQUEST_EMAIL: value })
      .IMPLEMENTATION_REQUEST_EMAIL;

  it('accepts an address or nothing', () => {
    expect(read('')).toBeUndefined();
    expect(read('team@example.com')).toBe('team@example.com');
    expect(() => read('team')).toThrow('IMPLEMENTATION_REQUEST_EMAIL');
  });
});

describe('self-hosted', () => {
  it.each([
    ['self_hosted', 0],
    ['cloud', 1],
  ])('registers the route in %s: %i controller', (mode, count) => {
    const previous = process.env.DEPLOYMENT_MODE;
    process.env.DEPLOYMENT_MODE = mode;
    try {
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const loaded = require('./implementation-requests.module');
        expect(
          Reflect.getMetadata(
            MODULE_METADATA.CONTROLLERS,
            loaded.ImplementationRequestsModule,
          ),
        ).toHaveLength(count);
      });
    } finally {
      if (previous === undefined) delete process.env.DEPLOYMENT_MODE;
      else process.env.DEPLOYMENT_MODE = previous;
    }
  });
});
