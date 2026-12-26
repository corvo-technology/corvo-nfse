import { parseEnvConfig } from './env.schema';

describe('monitor environment configuration', () => {
  it('padrões: desligado, sem destinatário e limites do desenho', () => {
    const env = parseEnvConfig({ NODE_ENV: 'test' });
    expect(env.MONITOR_ENABLED).toBe(false);
    expect(env.MONITOR_ALERT_EMAILS).toBeUndefined();
    expect(env.MONITOR_REPEAT_HOURS).toBe(0);
    expect(env.MONITOR_PIX_PENDING_MINUTES).toBe(60);
    expect(env.MONITOR_STUCK_INVOICE_MINUTES).toBe(60);
    expect(env.MONITOR_QUEUE_STALE_MINUTES).toBe(30);
    expect(env.MONITOR_REJECTION_RATE_PERCENT).toBe(30);
    expect(env.MONITOR_REJECTION_MIN_INVOICES).toBe(5);
    expect(env.MONITOR_CERT_EXPIRY_DAYS).toBe(15);
  });

  it('aceita valores do ambiente e recusa limites inválidos', () => {
    const env = parseEnvConfig({
      NODE_ENV: 'test',
      MONITOR_ENABLED: 'true',
      MONITOR_ALERT_EMAILS: 'a@x.test,b@x.test',
      MONITOR_REPEAT_HOURS: '12',
    });
    expect(env.MONITOR_ENABLED).toBe(true);
    expect(env.MONITOR_ALERT_EMAILS).toBe('a@x.test,b@x.test');
    expect(env.MONITOR_REPEAT_HOURS).toBe(12);
    expect(
      parseEnvConfig({ NODE_ENV: 'test', MONITOR_REPEAT_HOURS: '0' })
        .MONITOR_REPEAT_HOURS,
    ).toBe(0);
    expect(() =>
      parseEnvConfig({ NODE_ENV: 'test', MONITOR_REPEAT_HOURS: '-1' }),
    ).toThrow();
    expect(() =>
      parseEnvConfig({
        NODE_ENV: 'test',
        MONITOR_REJECTION_RATE_PERCENT: '150',
      }),
    ).toThrow();
  });
});
