import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { parseEnvConfig } from './env.schema';

describe('email environment configuration', () => {
  it('loads email credentials from an env file through Nest validation', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'corvo-email-env-'));
    const envFile = join(directory, '.env');
    const originalEnvironment = { ...process.env };
    const expected = {
      RESEND_API_KEY: 'ms_test_env_fixture',
      RESEND_BASE_URL: 'https://api.millionsend.com',
      EMAIL_FROM: 'Corvo <noreply@example.com>',
    };
    writeFileSync(
      envFile,
      [
        'NODE_ENV=test',
        ...Object.entries(expected).map(([key, value]) => `${key}=${value}`),
      ].join('\n'),
    );
    for (const key of Object.keys(expected)) delete process.env[key];

    try {
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            envFilePath: envFile,
            ignoreEnvVars: true,
            validate: parseEnvConfig,
          }),
        ],
      }).compile();
      try {
        const config = module.get(ConfigService);
        for (const [key, value] of Object.entries(expected)) {
          expect(config.get(key)).toBe(value);
          expect(process.env[key]).toBe(value);
        }
      } finally {
        await module.close();
      }
    } finally {
      process.env = originalEnvironment;
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('allows local configuration without email credentials', () => {
    expect(parseEnvConfig({ NODE_ENV: 'test' })).not.toHaveProperty(
      'RESEND_API_KEY',
    );
  });

  it('requires an SMTP URL only when SMTP is selected', () => {
    expect(
      parseEnvConfig({ NODE_ENV: 'test', SMTP_URL: 'unused value' })
        .EMAIL_PROVIDER,
    ).toBe('resend');
    expect(() =>
      parseEnvConfig({ NODE_ENV: 'test', EMAIL_PROVIDER: 'smtp' }),
    ).toThrow('SMTP_URL');
  });

  it('accepts SMTP in production without an HTTP API key', () => {
    const result = parseEnvConfig({
      NODE_ENV: 'production',
      DEPLOYMENT_MODE: 'self_hosted',
      PUBLIC_API_URL: 'https://api.example.test',
      AUTH_JWT_SECRET: 'x'.repeat(32),
      AUTH_CSRF_SIGNING_SECRET: 'x'.repeat(32),
      PUBLIC_CUSTOMER_SESSION_HMAC_SECRET: 'x'.repeat(32),
      DATABASE_URL: 'postgresql://postgres@localhost:5432/corvo',
      REDIS_URL: 'redis://localhost:6379',
      OTP_HMAC_SECRET: 'x'.repeat(32),
      NFSE_MASTER_KEY: 'x'.repeat(32),
      SECRETS_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
      STORAGE_PROVIDER: 's3',
      STORAGE_S3_ENDPOINT: 'https://s3.example.test',
      STORAGE_S3_ACCESS_KEY_ID: 'fixture',
      STORAGE_S3_SECRET_ACCESS_KEY: 'fixture',
      EMAIL_PROVIDER: 'smtp',
      SMTP_URL: 'smtps://smtp.example.test',
    });

    expect(result.EMAIL_PROVIDER).toBe('smtp');
    expect(result.RESEND_API_KEY).toBeUndefined();
  });

  it.each([
    'https://smtp.example.test',
    'smtp://smtp.example.test:0',
    'smtp://user@smtp.example.test',
    'smtp://user:%GG@smtp.example.test',
    'smtp://smtp.example.test/path',
    'smtp://smtp.example.test/?ignoreTLS=true',
  ])('rejects an invalid SMTP URL (%s)', (SMTP_URL) => {
    expect(() =>
      parseEnvConfig({ NODE_ENV: 'test', EMAIL_PROVIDER: 'smtp', SMTP_URL }),
    ).toThrow('SMTP_URL');
  });

  it('rejects an invalid email API base URL', () => {
    expect(() =>
      parseEnvConfig({
        NODE_ENV: 'test',
        RESEND_BASE_URL: 'invalid-url',
      }),
    ).toThrow();
  });
  it('accepts Microsoft Graph with its four settings and names a missing one', () => {
    const graph = {
      NODE_ENV: 'test',
      EMAIL_PROVIDER: 'graph',
      GRAPH_TENANT_ID: 'tenant-fixture',
      GRAPH_CLIENT_ID: 'client-fixture',
      GRAPH_CLIENT_SECRET: 'secret-fixture',
      GRAPH_SENDER: 'sender@example.test',
    };
    expect(parseEnvConfig(graph).EMAIL_PROVIDER).toBe('graph');
    expect(() => parseEnvConfig({ ...graph, GRAPH_SENDER: undefined })).toThrow(
      'GRAPH_SENDER',
    );
  });

  it('validates NFSE_SMTP_URL as an smtp:// or smtps:// URL and treats NFSE vars as optional', () => {
    const base = { NODE_ENV: 'test' };
    const none = parseEnvConfig(base);
    expect(none.NFSE_SMTP_URL).toBeUndefined();
    expect(none.NFSE_EMAIL_FROM).toBeUndefined();
    const ok = parseEnvConfig({
      ...base,
      NFSE_SMTP_URL: 'smtps://user:pass@smtp.example.test:465',
      NFSE_EMAIL_FROM: 'Fulano Serviços <fulano@example.test>',
    });
    expect(ok.NFSE_SMTP_URL).toBe('smtps://user:pass@smtp.example.test:465');
    expect(ok.NFSE_EMAIL_FROM).toBe('Fulano Serviços <fulano@example.test>');
    expect(
      parseEnvConfig({ ...base, NFSE_SMTP_URL: '' }).NFSE_SMTP_URL,
    ).toBeUndefined();
    expect(() =>
      parseEnvConfig({ ...base, NFSE_SMTP_URL: 'https://smtp.example.test' }),
    ).toThrow('NFSE_SMTP_URL');
  });
});
