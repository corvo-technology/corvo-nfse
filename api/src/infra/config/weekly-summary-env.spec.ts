import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { parseEnvConfig } from './env.schema';

const base = Object.fromEntries(
  Object.entries(
    parseEnv(
      readFileSync(join(__dirname, '../../../../deploy/.env.example'), 'utf8'),
    ),
  ).map(([key, value]) => [
    key,
    /<.*>/.test(value ?? '')
      ? key.endsWith('ENDPOINT')
        ? 'https://s3.example.com'
        : 'x'.repeat(40)
      : value,
  ]),
);
const env = (extra: Record<string, string> = {}) =>
  parseEnvConfig({
    ...base,
    SECRETS_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    DATABASE_URL: 'postgresql://runtime:pw@postgres:5432/corvo_dev',
    REDIS_URL: 'redis://redis:6379',
    ...extra,
  });

describe('weekly summary environment', () => {
  it('has no sender of its own, replies go to pedro@corvo.tech, flag on', () => {
    const config = env();
    expect(config.WEEKLY_SUMMARY_FROM).toBeUndefined();
    expect(config.WEEKLY_SUMMARY_REPLY_TO).toBe('pedro@corvo.tech');
    expect(config.LIFECYCLE_EMAIL_WEEKLY_SUMMARY).toBe(true);
  });

  it('an empty sender counts as unset', () => {
    expect(
      env({ WEEKLY_SUMMARY_FROM: '' }).WEEKLY_SUMMARY_FROM,
    ).toBeUndefined();
  });

  it('the sender, reply-to and flag can be changed', () => {
    const config = env({
      WEEKLY_SUMMARY_FROM: 'Ana <ana@example.com>',
      WEEKLY_SUMMARY_REPLY_TO: 'ana@example.com',
      LIFECYCLE_EMAIL_WEEKLY_SUMMARY: 'false',
    });
    expect(config.WEEKLY_SUMMARY_FROM).toBe('Ana <ana@example.com>');
    expect(config.WEEKLY_SUMMARY_REPLY_TO).toBe('ana@example.com');
    expect(config.LIFECYCLE_EMAIL_WEEKLY_SUMMARY).toBe(false);
  });
});
