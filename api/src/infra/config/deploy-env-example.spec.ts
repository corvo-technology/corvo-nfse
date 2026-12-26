import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { parseEnvConfig } from './env.schema';

// Keys only Docker Compose, the web or the setup script read; the API schema does not know them.
const composeOnly = new Set([
  'WEB_PORT',
  'API_PORT',
  'WEB_BIND_ADDRESS',
  'API_BIND_ADDRESS',
  'WEB_DOMAIN',
  'API_DOMAIN',
  'APP_ORIGIN',
  'POSTGRES_PASSWORD',
  'POSTGRES_RUNTIME_PASSWORD',
  'PROXY_SHARED_SECRET',
  'TRUST_CF_CONNECTING_IP',
]);

const example = readFileSync(
  join(__dirname, '../../../../deploy/.env.example'),
  'utf8',
);
const values = parseEnv(example);
const filled = Object.fromEntries(
  Object.entries(values).map(([key, value]) => [
    key,
    /<.*>/.test(value ?? '')
      ? key.endsWith('ENDPOINT')
        ? 'https://s3.example.com'
        : 'x'.repeat(40)
      : value,
  ]),
);

describe('deploy/.env.example', () => {
  it('boots the API once its placeholders are filled in', () => {
    const config = parseEnvConfig({
      ...filled,
      SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
      DATABASE_URL: 'postgresql://runtime:pw@postgres:5432/corvo_dev',
      REDIS_URL: 'redis://redis:6379',
    });
    expect(config.DEPLOYMENT_MODE).toBe('self_hosted');
    expect(config.NFE_PRODUCTION_ENABLED).toBe(false);
    expect(config.DATA_RETENTION_ENABLED).toBe(false);
  });

  it('rejects an SMTP URL with only a username in the production preflight', () => {
    const directory = mkdtempSync(join(tmpdir(), 'corvo-deploy-env-'));
    const repoRoot = join(__dirname, '../../../..');
    const script = 'scripts/check-deploy-env.mjs';
    const smtpUrl = 'smtp://fixture-user@smtp.corvo.test';

    try {
      for (const file of [
        script,
        'api/src/infra/external/email/smtp-url.cjs',
      ]) {
        const target = join(directory, file);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(join(repoRoot, file), target);
      }
      const envFile = join(directory, 'deploy/.env');
      mkdirSync(dirname(envFile));
      const config = {
        ...filled,
        APP_ORIGIN: 'https://corvo.test',
        PUBLIC_API_URL: 'https://api.corvo.test',
        STORAGE_S3_ENDPOINT: 'https://s3.corvo.test',
        SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
        EMAIL_PROVIDER: 'smtp',
        RESEND_API_KEY: '',
        SMTP_URL: smtpUrl,
      };
      writeFileSync(
        envFile,
        Object.entries(config)
          .map(([key, value]) => `${key}=${value}`)
          .join('\n'),
      );

      const result = spawnSync(process.execPath, [join(directory, script)], {
        encoding: 'utf8',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('SMTP_URL');
      expect(result.stderr).not.toContain(smtpUrl);

      writeFileSync(
        envFile,
        readFileSync(envFile, 'utf8').replace(
          smtpUrl,
          'smtps://smtp.corvo.test',
        ),
      );
      const valid = spawnSync(process.execPath, [join(directory, script)], {
        encoding: 'utf8',
      });
      expect(valid.stderr).toBe('');
      expect(valid.status).toBe(0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('lists every key the API needs in production and not the removed NFE_ENABLED', () => {
    expect(example).not.toMatch(/^#?\s*NFE_ENABLED=/m);
    for (const key of [
      'PUBLIC_API_URL',
      'OTP_HMAC_SECRET',
      'NFSE_MASTER_KEY',
      'RESEND_API_KEY',
      'SECRETS_ENCRYPTION_KEY',
      'PUBLIC_CUSTOMER_SESSION_HMAC_SECRET',
      'AUTH_JWT_SECRET',
      'AUTH_CSRF_SIGNING_SECRET',
      'STORAGE_S3_ENDPOINT',
      'STORAGE_S3_ACCESS_KEY_ID',
      'STORAGE_S3_SECRET_ACCESS_KEY',
    ]) {
      expect(values).toHaveProperty(key);
    }
  });

  it('only sets keys the API schema or Compose know', () => {
    const source = readFileSync(join(__dirname, 'env.schema.ts'), 'utf8');
    const known = new Set(
      [...source.matchAll(/^ {4}([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]),
    );
    const unknown = Object.keys(values).filter(
      (key) => !known.has(key) && !composeOnly.has(key),
    );
    expect(unknown).toEqual([]);
  });
});
