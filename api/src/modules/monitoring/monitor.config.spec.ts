import type { ConfigService } from '@nestjs/config';
import { readMonitorConfig } from './monitor.config';

const config = (values: Record<string, unknown>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe('readMonitorConfig', () => {
  it('padrões seguros: desligado, sem e-mail e sem cobrança', () => {
    const cfg = readMonitorConfig(config({}));
    expect(cfg.enabled).toBe(false);
    expect(cfg.alertEmails).toEqual([]);
    expect(cfg.repeatHours).toBe(6);
    expect(cfg.appUrl).toBe('https://www.corvo.tech/app');
  });

  it('lista de e-mails: separa por vírgula, minúscula e sem repetir', () => {
    const cfg = readMonitorConfig(
      config({ MONITOR_ALERT_EMAILS: ' A@x.com, b@x.com ,a@x.com,' }),
    );
    expect(cfg.alertEmails).toEqual(['a@x.com', 'b@x.com']);
  });

  it('cobrança ligada só na nuvem com provedor de pagamento', () => {
    expect(
      readMonitorConfig(
        config({
          DEPLOYMENT_MODE: 'cloud',
          PAYMENT_ALLOWED_PROVIDERS: 'stripe',
        }),
      ),
    ).toMatchObject({ billingEnabled: true, pixEnabled: false });
    expect(
      readMonitorConfig(
        config({
          DEPLOYMENT_MODE: 'cloud',
          PAYMENT_ALLOWED_PROVIDERS: 'stripe, woovi',
        }),
      ),
    ).toMatchObject({ billingEnabled: true, pixEnabled: true });
    expect(
      readMonitorConfig(
        config({
          DEPLOYMENT_MODE: 'self_hosted',
          PAYMENT_ALLOWED_PROVIDERS: 'stripe',
        }),
      ).billingEnabled,
    ).toBe(false);
    expect(
      readMonitorConfig(
        config({ DEPLOYMENT_MODE: 'cloud', PAYMENT_ALLOWED_PROVIDERS: '' }),
      ).billingEnabled,
    ).toBe(false);
  });

  it('tira a barra final da URL do app', () => {
    expect(
      readMonitorConfig(config({ APP_URL: 'https://x.test/app/' })).appUrl,
    ).toBe('https://x.test/app');
  });
});
