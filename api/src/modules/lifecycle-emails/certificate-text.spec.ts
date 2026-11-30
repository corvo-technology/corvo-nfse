import { certificateItems } from './weekly-summary.model';
import { certificateText } from './lifecycle-emails.service';

// Friday 2026-11-27, 16:00 in São Paulo.
const now = new Date('2026-11-27T19:00:00Z');
const hour = 3_600_000;

const textFor = (offsetMs: number): string => {
  const [item] = certificateItems(
    [
      {
        companyId: 'a',
        companyName: 'Acme',
        validUntil: new Date(now.getTime() + offsetMs),
      },
    ],
    now,
  );
  if (item.kind !== 'certificate') throw new Error('expected a certificate');
  return certificateText(item.companyName, item.days, item.expired);
};

describe('certificateText', () => {
  it('expired 2 hours ago, same day: "venceu hoje"', () => {
    expect(textFor(-2 * hour)).toBe('Certificado A1 de Acme venceu hoje');
  });

  it('expires in 2 hours, same day: "vence hoje"', () => {
    expect(textFor(2 * hour)).toBe('Certificado A1 de Acme vence hoje');
  });

  it('expired yesterday: "venceu há 1 dia"', () => {
    expect(textFor(-20 * hour)).toBe('Certificado A1 de Acme venceu há 1 dia');
  });

  it('plurals', () => {
    expect(textFor(-3 * 24 * hour)).toBe(
      'Certificado A1 de Acme venceu há 3 dias',
    );
    expect(textFor(9 * hour)).toBe('Certificado A1 de Acme vence em 1 dia');
    expect(textFor(12 * 24 * hour)).toBe(
      'Certificado A1 de Acme vence em 12 dias',
    );
  });
});
