import {
  bigNumbers,
  weeklySummaryEmail,
  type WeeklySummaryEmailInput,
} from './weekly-summary-email';

const full: WeeklySummaryEmailInput = {
  name: 'Maria Souza',
  weekLabel: '21/11 – 27/11',
  attention: [
    { text: '2 notas rejeitadas', url: 'https://www.corvo.tech/app/invoices' },
    { text: 'Certificado A1 de Acme vence em 12 dias' },
  ],
  dashboardUrl: 'https://www.corvo.tech/app/',
  unsubscribeUrl: 'https://www.corvo.tech/unsubscribe?token=abc',
  stats: {
    count: 47,
    total: 'R$ 38.420',
    countChange: { kind: 'up', percent: 12 },
    valueChange: { kind: 'down', percent: 3 },
    byType: [{ label: 'NFS-e', count: 47, total: 'R$ 38.420,00' }],
    byCompany: [],
    topCustomers: [{ name: 'Ana <Silva>', total: 'R$ 9.000,00' }],
  },
};

describe('weeklySummaryEmail', () => {
  it('full version: subject, greeting, numbers, delta, tables, CTA, signature, footer', () => {
    const mail = weeklySummaryEmail(full);
    expect(mail.subject).toBe('Sua semana na Corvo: 47 notas, R$ 38.420');
    expect(mail.html).toContain('RESUMO DA SEMANA');
    expect(mail.html).toContain('21/11 – 27/11');
    expect(mail.html).toContain('Maria, sua semana:');
    expect(mail.html).toContain('↑ 12% nas notas');
    expect(mail.html).toContain('↓ 3% no valor');
    expect(mail.html).toContain('Pede atenção');
    expect(mail.html).toContain('Clientes da semana');
    expect(mail.html).toContain('Ver painel completo');
    expect(mail.html).toContain('Bom fim de semana.');
    expect(mail.html).toContain('Parar de receber o resumo semanal');
    expect(mail.html).not.toContain('Por empresa');
  });

  it('writes every count with the pt-BR thousands separator, in HTML and text', () => {
    const mail = weeklySummaryEmail({
      ...full,
      stats: {
        ...full.stats!,
        count: 4397,
        byType: [{ label: 'NFS-e', count: 4397, total: 'R$ 38.420,00' }],
        byCompany: [{ name: 'Acme', count: 1234, total: 'R$ 20.000,00' }],
      },
    });
    expect(mail.subject).toContain('4.397 notas');
    expect(mail.html).toContain('>4.397<');
    expect(mail.html).toContain('1.234 notas');
    expect(mail.html).not.toMatch(/\b4397\b|\b1234\b/);
    expect(mail.text).toContain('NFS-e: 4.397 · R$ 38.420,00');
    expect(mail.text).toContain('Acme: 1.234 · R$ 20.000,00');
    expect(mail.text).not.toMatch(/\b4397\b|\b1234\b/);
  });

  it('escapes what comes from data', () => {
    expect(weeklySummaryEmail(full).html).toContain('Ana &lt;Silva&gt;');
  });

  it('is email-safe: tables, inline styles, 600px, dark-mode hook, no scripts', () => {
    const { html } = weeklySummaryEmail(full);
    expect(html).toContain('max-width:600px');
    expect(html).toContain('role="presentation"');
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).not.toMatch(/<script|<link |display:flex|display:grid/);
  });

  it('has a plain-text twin with the same content', () => {
    const { text } = weeklySummaryEmail(full);
    expect(text).toContain('RESUMO DA SEMANA · 21/11 – 27/11');
    expect(text).toContain('Maria, sua semana: 47 notas, R$ 38.420');
    expect(text).toContain(
      '↑ 12% nas notas · ↓ 3% no valor vs. semana passada',
    );
    expect(text).toContain(
      '· 2 notas rejeitadas → https://www.corvo.tech/app/invoices',
    );
    expect(text).toContain('NFS-e: 47 · R$ 38.420,00');
    expect(text).toContain('Pedro');
    expect(text).toContain('unsubscribe?token=abc');
  });

  it('shows the per-company table when the data has it', () => {
    const mail = weeklySummaryEmail({
      ...full,
      stats: {
        ...full.stats!,
        byCompany: [
          { name: 'Acme', count: 30, total: 'R$ 20.000,00' },
          { name: 'Beta', count: 17, total: 'R$ 18.420,00' },
        ],
      },
    });
    expect(mail.html).toContain('Por empresa');
    expect(mail.text).toContain('Acme: 30');
  });

  it('a previous week of zero reads as a first week, not as an infinite percentage', () => {
    const mail = weeklySummaryEmail({
      ...full,
      stats: {
        ...full.stats!,
        countChange: { kind: 'new' },
        valueChange: { kind: 'new' },
      },
    });
    expect(mail.html).toContain('Semana de estreia');
    expect(mail.text).not.toMatch(/\d+%/);
  });

  it('short version: no stats, no tables, still attention, CTA and signature', () => {
    const mail = weeklySummaryEmail({ ...full, stats: undefined });
    expect(mail.subject).toBe(
      'Sua semana na Corvo: alguns pontos pedem atenção',
    );
    expect(mail.html).toContain('Maria, semana parada por aqui.');
    expect(mail.html).toContain(
      'Sua conta está pronta para emitir quando precisar.',
    );
    expect(mail.html).toContain('Pede atenção');
    expect(mail.html).toContain('Ver painel completo');
    expect(mail.html).toContain('Pedro');
    expect(mail.html).not.toContain('Por tipo');
    expect(mail.html).not.toContain('Clientes da semana');
  });

  it('short version without attention items hides that section', () => {
    const mail = weeklySummaryEmail({
      ...full,
      stats: undefined,
      attention: [],
    });
    expect(mail.subject).toBe('Sua semana na Corvo: semana tranquila');
    expect(mail.html).not.toContain('Pede atenção');
  });

  it('works without a name', () => {
    expect(weeklySummaryEmail({ ...full, name: '' }).html).toContain(
      'Sua semana:',
    );
  });
});

describe('big numbers and long text', () => {
  it('short numbers stay on one line at 44px', () => {
    const html = bigNumbers(47, 'R$ 38.420');
    expect(html).toContain('font-size:44px');
    expect(html).not.toContain('<br>');
  });

  it('big numbers go on two lines at a smaller size, with a phone rule', () => {
    const html = bigNumbers(12_345, 'R$ 12.345.678');
    expect(html).toContain('<br>');
    expect(html).toMatch(/font-size:(34|28)px/);
    expect(html).toContain('big-long');
    const mail = weeklySummaryEmail({
      ...full,
      stats: { ...full.stats!, count: 12_345, total: 'R$ 12.345.678' },
    });
    expect(mail.html).toContain('.big-long { font-size:26px');
    expect(mail.subject).toBe(
      'Sua semana na Corvo: 12.345 notas, R$ 12.345.678',
    );
  });

  it('the longest values shrink the most', () => {
    const size = (total: string) =>
      Number(/font-size:(\d+)px/.exec(bigNumbers(12_345, total))![1]);
    expect(size('R$ 12.345.678,90')).toBeLessThan(size('R$ 1.234'));
  });

  it('names can break anywhere, so a long one never widens the table', () => {
    const mail = weeklySummaryEmail({
      ...full,
      stats: {
        ...full.stats!,
        topCustomers: [{ name: 'X'.repeat(90), total: 'R$ 1,00' }],
        byType: [{ label: 'NFS-e', count: 1, total: 'R$ 1,00' }],
      },
    });
    expect(mail.html).toContain('word-break:break-word');
  });

  it('accents and emoji render as they are', () => {
    const mail = weeklySummaryEmail({
      ...full,
      name: 'José Ângelo',
      stats: {
        ...full.stats!,
        topCustomers: [{ name: 'Padaria Pão & Café 🥐', total: 'R$ 1,00' }],
      },
    });
    expect(mail.html).toContain('José, sua semana:');
    expect(mail.html).toContain('Padaria Pão &amp; Café 🥐');
    expect(mail.html).toContain('<meta charset="utf-8">');
    expect(mail.text).toContain('Padaria Pão & Café 🥐');
  });
});
