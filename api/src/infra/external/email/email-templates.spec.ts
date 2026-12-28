import {
  certificateExpiringEmail,
  creditsLowEmail,
  firstInvoiceEmail,
  invoiceRejectedHelpEmail,
  monthlySummaryEmail,
  paymentPendingEmail,
  emailLayout,
  planActivatedEmail,
  nfceAuthorizedEmail,
  nfeAuthorizedEmail,
  formatFromHeader,
  nfseDocumentsReadyEmail,
  otpEmail,
  paragraph,
  schedulePausedEmail,
  scheduleRetryEmail,
  senderDisplayName,
  toTitleCase,
  welcomeEmail,
  accountantPackageEmail,
} from './email-templates';

const nfse = {
  companyName: 'Acme',
  customerName: 'Ana',
  amount: 'R$ 100,00',
  number: '42',
  issueDate: '07/11/2026',
  description: 'Consultoria',
  links: {
    pdf: 'https://api.corvo.tech/d/tok/pdf',
    xml: 'https://api.corvo.tech/d/tok/xml',
  },
};

describe('email templates', () => {
  it('wraps every email with the Corvo logo', () => {
    expect(otpEmail({ code: '123456', expiresInMinutes: 10 }).html).toContain(
      'https://www.corvo.tech/icon-192.png',
    );
  });

  it('shows the code in html and text', () => {
    const email = otpEmail({ code: '382815', expiresInMinutes: 10 });
    expect(email.html).toContain('382815');
    expect(email.text).toContain('382815');
    expect(email.text).toContain('10 minutos');
  });

  it('greets by name when there is one, and never invents one when there is not', () => {
    const named = welcomeEmail({
      name: 'Maria',
      dashboardUrl: 'https://x.test',
    });
    expect(named.text).toContain('Olá, Maria.');
    for (const name of ['', '   ', undefined]) {
      const email = welcomeEmail({ name, dashboardUrl: 'https://x.test' });
      expect(email.text).toContain('Olá. Sua conta');
      expect(email.text).not.toContain('Olá, .');
    }
  });

  it('escapes user-provided text', () => {
    const email = welcomeEmail({
      name: '<script>x</script>',
      dashboardUrl: 'https://corvo.tech/app',
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
  });

  it('keeps the link in the button and in the text', () => {
    const email = creditsLowEmail({
      planName: 'Pro',
      remaining: 3,
      total: 100,
      notes: 'service' as const,
      billingUrl: 'https://corvo.tech/app/billing',
    });
    expect(email.html).toContain('href="https://corvo.tech/app/billing"');
    expect(email.text).toContain('https://corvo.tech/app/billing');
    expect(email.html).toContain('Comprar créditos');
  });

  it('says in how many days the credits end, only when it is known', () => {
    const base = {
      planName: 'Pro',
      remaining: 3,
      total: 100,
      notes: 'service' as const,
      billingUrl: 'https://corvo.tech/app/billing',
    };
    expect(creditsLowEmail({ ...base, daysLeft: 4 }).text).toContain(
      'No ritmo atual, seus créditos acabam em ~4 dias.',
    );
    expect(creditsLowEmail({ ...base, daysLeft: 1 }).text).toContain('~1 dia.');
    expect(creditsLowEmail(base).text).not.toContain('No ritmo atual');
    expect(creditsLowEmail({ ...base, daysLeft: null }).text).not.toContain(
      'No ritmo atual',
    );
  });

  it('explains a rejected invoice and links to the fix', () => {
    const email = invoiceRejectedHelpEmail({
      reason: 'Tire o número do cadastro.',
      invoiceUrl: 'https://corvo.tech/app/invoices/i1',
    });
    expect(email.subject).toBe('Uma nota foi rejeitada');
    expect(email.text).toContain('O que aconteceu: Tire o número do cadastro.');
    expect(email.html).toContain('href="https://corvo.tech/app/invoices/i1"');
    expect(email.html).toContain('Corrigir e emitir de novo');
    expect(email.text).not.toContain('!');
  });

  it('congratulates on the first invoice and points to the billing integration', () => {
    const sent = firstInvoiceEmail({
      customerEmailed: true,
      integrationsUrl: 'https://corvo.tech/app/integrations',
    });
    expect(sent.subject).toBe('Sua primeira nota fiscal saiu');
    expect(sent.text).toContain('enviada por e-mail ao seu cliente');
    expect(sent.text).toContain('agende as notas que se repetem');
    expect(sent.text).toContain('cadastre o seu contador');
    expect(sent.html).toContain('href="https://corvo.tech/app/integrations"');
    expect(sent.html).toContain('Conectar minha cobrança');
    expect(sent.text).not.toContain('!');
    expect(
      firstInvoiceEmail({
        customerEmailed: false,
        integrationsUrl: 'https://x/i',
      }).text,
    ).toContain('baixar o PDF e o XML');
  });

  it('summarizes the month with the accountant button that fits', () => {
    const input = {
      monthLabel: 'outubro de 2026',
      count: 12,
      total: 'R$ 3.450,00',
      topCustomers: ['Ana Silva', 'Beta Ltda', 'Casa Verde'],
      rejected: 2,
      creditsRemaining: { services: 38, products: 500 },
      accountantUrl: 'https://corvo.tech/app/companies/c1',
    };
    const withAccountant = monthlySummaryEmail({
      ...input,
      hasAccountant: true,
    });
    expect(withAccountant.subject).toBe(
      'Resumo de outubro de 2026: 12 notas emitidas',
    );
    expect(withAccountant.text).toContain('12 notas, somando R$ 3.450,00');
    expect(withAccountant.text).toContain(
      'Clientes de maior valor: Ana Silva, Beta Ltda, Casa Verde.',
    );
    expect(withAccountant.text).toContain('2 notas foram rejeitadas');
    expect(withAccountant.text).toContain('Ainda restam 38 notas');
    expect(withAccountant.html).toContain('Enviar ao contador');
    expect(withAccountant.html).toContain(
      'href="https://corvo.tech/app/companies/c1"',
    );
    const without = monthlySummaryEmail({
      ...input,
      count: 1,
      rejected: 0,
      topCustomers: ['Ana Silva'],
      hasAccountant: false,
    });
    expect(without.subject).toBe('Resumo de outubro de 2026: 1 nota emitida');
    expect(without.html).toContain('Cadastrar contador');
    expect(without.text).toContain('Cliente de maior valor: Ana Silva.');
    expect(without.text).not.toContain('rejeitada');
    expect(without.text).not.toContain('!');
  });

  it('reminds about an unpaid purchase and says nothing was charged', () => {
    const email = paymentPendingEmail({
      what: '50 notas',
      billingUrl: 'https://corvo.tech/app/billing',
    });
    expect(email.subject).toBe('Seu pagamento ficou pendente');
    expect(email.text).toContain('comprar 50 notas');
    expect(email.text).toContain('Nada foi cobrado');
    expect(email.html).toContain('href="https://corvo.tech/app/billing"');
    expect(email.html).toContain('Tentar de novo');
    expect(email.text).not.toContain('!');
  });

  it('builds the schedule emails', () => {
    expect(
      scheduleRetryEmail({
        count: 2,
        schedules: 'Mensal',
        reason: 'sem créditos',
        billingUrl: 'https://x/b',
        schedulesUrl: 'https://x/s',
      }).text,
    ).toContain('sem créditos');
    expect(
      schedulePausedEmail({
        companyName: 'Acme',
        amount: 'R$ 10,00',
        reason: 'falhou',
        schedulesUrl: 'https://x/s',
      }).subject,
    ).toBe('Uma nota recorrente foi pausada');
  });

  it('sends a certificate failure to the certificate, not to billing', () => {
    const retry = scheduleRetryEmail({
      count: 1,
      schedules: 'Mensal',
      reason: 'o certificado digital venceu',
      billingUrl: 'https://x/b',
      schedulesUrl: 'https://x/s',
      certificateUrl: 'https://x/c',
    });
    expect(retry.html).toContain('href="https://x/c"');
    expect(retry.html).toContain('Enviar novo certificado');
    expect(retry.html).not.toContain('https://x/b');
    const paused = schedulePausedEmail({
      companyName: 'Acme',
      amount: 'R$ 10,00',
      reason: 'o certificado digital venceu',
      schedulesUrl: 'https://x/s',
      certificateUrl: 'https://x/c',
    });
    expect(paused.html).toContain('href="https://x/c"');
    expect(paused.html).toContain('Enviar novo certificado');
  });

  it('marks only test invoices with [TESTE]', () => {
    expect(nfseDocumentsReadyEmail({ ...nfse, isTest: true }).subject).toMatch(
      /^\[TESTE\] /,
    );
    expect(
      nfseDocumentsReadyEmail({ ...nfse, isTest: false }).subject,
    ).not.toContain('[TESTE]');
  });

  it('writes the invoice email as the issuing company, not as Corvo', () => {
    const email = nfseDocumentsReadyEmail({
      ...nfse,
      companyName: 'Greenflow',
      customerName: 'PEDRO HENRIQUE DA SILVA',
      amount: 'R$ 1.500,00',
      isTest: false,
    });
    expect(email.subject).toBe('Greenflow - Sua nota fiscal nº 42');
    expect(email.text).toContain('Olá, Pedro Henrique da Silva,');
    expect(email.text).toContain('Você recebeu uma nota fiscal');
    expect(email.text).toContain('Emitente: Greenflow');
    expect(email.text).toContain('Número: 42');
    expect(email.text).toContain('Data de emissão: 07/11/2026');
    expect(email.text).toContain('Consultoria: R$ 1.500,00');
    expect(email.text).toContain(
      'Este e-mail foi enviado pelo sistema de emissão de nota fiscal Corvo. Em caso de dúvidas, fale direto com Greenflow.',
    );
    expect(email.html).not.toContain('icon-192.png');
    expect(email.html).not.toContain('#2f7a55');
    expect(email.text).not.toContain('!');
    expect(email.text).not.toContain('Chave de acesso');
    expect(email.text).not.toContain('Protocolo');
  });

  it('carries the download links instead of attachments in the NFS-e e-mail', () => {
    const email = nfseDocumentsReadyEmail({ ...nfse, isTest: false });
    expect(email.html).toContain('href="https://api.corvo.tech/d/tok/pdf"');
    expect(email.html).toContain('href="https://api.corvo.tech/d/tok/xml"');
    expect(email.html).toContain('Baixar PDF');
    expect(email.html).toContain('Baixar XML');
    expect(email.text).toContain(
      'Baixar PDF: https://api.corvo.tech/d/tok/pdf',
    );
    expect(email.text).not.toContain('Ver a nota');
    expect(email.text).not.toContain('anexado');
  });

  it('shows the protocol only when there is one, and greets without a name', () => {
    const withProtocol = nfseDocumentsReadyEmail({
      ...nfse,
      customerName: '  ',
      protocol: '123456',
      isTest: false,
    });
    expect(withProtocol.text).toContain('Protocolo de autorização: 123456');
    expect(withProtocol.text.startsWith('Olá,\n')).toBe(true);
  });

  it('cuts a long service description', () => {
    const email = nfseDocumentsReadyEmail({
      ...nfse,
      description: 'x'.repeat(300),
      isTest: false,
    });
    expect(email.text).not.toContain('x'.repeat(141));
    expect(email.text).toContain('…');
  });

  it('turns ALL CAPS names into Title Case and leaves mixed case alone', () => {
    expect(toTitleCase('MARIA DAS GRAÇAS E SILVA')).toBe(
      'Maria das Graças e Silva',
    );
    expect(toTitleCase('DA SILVA')).toBe('Da Silva');
    expect(toTitleCase('Ana de Souza')).toBe('Ana de Souza');
    expect(toTitleCase('  ')).toBe('');
  });

  it('cleans the sender name and quotes it only when needed', () => {
    expect(formatFromHeader('Greenflow', 'noreply@corvo.tech')).toBe(
      'Greenflow <noreply@corvo.tech>',
    );
    expect(formatFromHeader('Acme Ltda.', 'noreply@corvo.tech')).toBe(
      '"Acme Ltda." <noreply@corvo.tech>',
    );
    expect(formatFromHeader('', 'noreply@corvo.tech')).toBe(
      'Corvo <noreply@corvo.tech>',
    );
    expect(senderDisplayName('x'.repeat(100))).toHaveLength(64);
  });

  it('does not let a company name inject headers or addresses', () => {
    const evil = 'Evil"\r\nBcc: x@y.com <a@b.com>';
    const name = senderDisplayName(evil);
    expect(name).not.toMatch(/["<>\r\n]/);
    const from = formatFromHeader(evil, 'noreply@corvo.tech');
    expect(from).not.toMatch(/[\r\n]/);
    expect(from.endsWith(' <noreply@corvo.tech>')).toBe(true);
    const email = nfseDocumentsReadyEmail({
      ...nfse,
      companyName: evil,
      isTest: false,
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it('writes the NF-e e-mail in plain pt-BR, with the key and the download links, no attachments', () => {
    const nfe = {
      companyName: 'Acme',
      customerName: 'Ana',
      amount: 'R$ 100,00',
      number: '10',
      series: '1',
      issueDate: '26/11/2026',
      accessKey: '35261111222333000181550010000000101123456783',
      links: nfse.links,
      isTest: false,
    };
    const live = nfeAuthorizedEmail(nfe);
    expect(live.subject).toBe('Sua nota fiscal eletrônica nº 10 - Acme');
    expect(live.text).toContain('Chave de acesso: 3526');
    expect(live.text).toContain('DANFE em PDF');
    expect(live.text).not.toContain('anexo');
    expect(live.html).toContain('href="https://api.corvo.tech/d/tok/pdf"');
    expect(live.html).toContain('Baixar XML');
    expect(live.text).toContain('Baixar PDF: https://api.corvo.tech/d/tok/pdf');
    expect(live.text).toContain('Baixar XML: https://api.corvo.tech/d/tok/xml');
    expect(live.text).not.toContain('Ver a nota');
    expect(live.html).not.toContain('icon-192.png');
    expect(live.text).not.toContain('homologação');
    const test = nfeAuthorizedEmail({ ...nfe, isTest: true });
    expect(test.subject).toBe(
      '[TESTE] Sua nota fiscal eletrônica nº 10 - Acme',
    );
    expect(test.text).toContain('não tem valor fiscal');
  });

  it('writes the NFC-e e-mail with the cupom and the XML, with or without the name', () => {
    const nfce = {
      companyName: 'Acme',
      customerName: '',
      amount: 'R$ 20,00',
      number: '31',
      series: '1',
      issueDate: '26/11/2026',
      accessKey: '35261111222333000181650010000000311123456780',
      links: nfse.links,
      isTest: false,
    };
    const live = nfceAuthorizedEmail(nfce);
    expect(live.subject).toBe('Sua NFC-e nº 31 - Acme');
    expect(live.text).toContain('Olá! A empresa Acme');
    expect(live.text).toContain('DANFCE');
    expect(live.text).toContain('Baixar XML: https://api.corvo.tech/d/tok/xml');
    expect(live.text).toContain('Chave de acesso: 3526');
    expect(live.text).not.toContain('homologação');
    const test = nfceAuthorizedEmail({
      ...nfce,
      customerName: 'Ana',
      isTest: true,
    });
    expect(test.subject).toBe('[TESTE] Sua NFC-e nº 31 - Acme');
    expect(test.text).toContain('Olá, Ana!');
    expect(test.text).toContain('não tem valor fiscal');
  });

  it('says the files are attached, with no download buttons, when there are no links', () => {
    const note = {
      companyName: 'Acme',
      customerName: 'Ana',
      amount: 'R$ 20,00',
      number: '31',
      series: '1',
      issueDate: '26/11/2026',
      accessKey: '35261111222333000181650010000000311123456780',
      links: null,
      isTest: false,
    };
    const emails = [
      nfseDocumentsReadyEmail({ ...nfse, links: null, isTest: false }),
      nfeAuthorizedEmail(note),
      nfceAuthorizedEmail(note),
    ];
    for (const email of emails) {
      expect(email.text).toContain('em anexo neste e-mail');
      expect(email.html).toContain('em anexo neste e-mail');
      expect(email.text).not.toContain('Baixar PDF');
      expect(email.html).not.toContain('Baixar PDF');
      expect(email.text).not.toContain('pelos botões');
    }
  });

  it('keeps the NF-e and NFC-e subjects on one line, whatever the company name has', () => {
    const base = {
      companyName: 'Acme\r\nBcc: x@y.com',
      customerName: 'Ana',
      amount: 'R$ 1,00',
      number: '1',
      series: '1',
      issueDate: '26/11/2026',
      accessKey: '1',
      links: nfse.links,
      isTest: false,
    };
    expect(nfeAuthorizedEmail(base).subject).toBe(
      'Sua nota fiscal eletrônica nº 1 - Acme Bcc: x@y.com',
    );
    expect(nfceAuthorizedEmail(base).subject).toBe(
      'Sua NFC-e nº 1 - Acme Bcc: x@y.com',
    );
  });

  it('escapes what the issuer typed in the NF-e e-mail', () => {
    const email = nfeAuthorizedEmail({
      companyName: 'A & B <x>',
      customerName: '"Ana"',
      amount: 'R$ 1,00',
      number: '1',
      series: '1',
      issueDate: '26/11/2026',
      accessKey: '1',
      links: nfse.links,
      isTest: false,
    });
    expect(email.html).toContain('A &amp; B &lt;x&gt;');
    expect(email.html).not.toContain('<x>');
  });

  it('lays out plain blocks', () => {
    expect(emailLayout('Oi', [paragraph('a'), paragraph('b')]).text).toBe(
      'a\n\nb',
    );
  });

  describe('certificateExpiringEmail', () => {
    const base = {
      stage: 30 as const,
      validUntil: '20/12/2026',
      certificateUrl: 'https://corvo.tech/app/companies',
    };

    it('keeps the text for one company with its own certificate', () => {
      const mail = certificateExpiringEmail({
        ...base,
        companyNames: ['Acme'],
        purpose: 'company',
      });
      expect(mail.html).toContain(
        'O certificado digital da empresa Acme vence em 20/12/2026.',
      );
    });

    it('lists the companies by name for an office certificate, with no tax id', () => {
      const mail = certificateExpiringEmail({
        ...base,
        stage: 0,
        companyNames: ['Alfa', 'Beta'],
        purpose: 'proxy',
        holderName: 'Escritorio Exemplo',
      });
      expect(mail.html).toContain(
        'certificado do procurador Escritorio Exemplo',
      );
      expect(mail.html).toContain('venceu em 20/12/2026');
      expect(mail.html).toContain('Alfa, Beta.');
      expect(mail.html).not.toMatch(/\d{14}/);
    });

    it('shows the first companies and counts the rest', () => {
      const names = Array.from({ length: 50 }, (_, i) => `Empresa ${i}`);
      const mail = certificateExpiringEmail({
        ...base,
        companyNames: names,
        purpose: 'proxy',
      });
      expect(mail.html).toContain('Empresa 19');
      expect(mail.html).not.toContain('Empresa 20,');
      expect(mail.html).toContain('e mais 30 empresa(s).');
    });
  });
});

describe('accountantPackageEmail CNPJ', () => {
  const email = (companyTaxId: string) =>
    accountantPackageEmail({
      companyName: 'Acme',
      companyTaxId,
      monthLabel: 'novembro de 2026',
      count: 2,
      total: 'R$ 10,00',
      downloadUrl: 'https://api.corvo.tech/d/tok',
      expiresOn: '18/12/2026',
    }).html;

  it('formats a numeric and an alphanumeric CNPJ', () => {
    expect(email('11222333000181')).toContain('11.222.333/0001-81');
    expect(email('12ABC34501DE35')).toContain('12.ABC.345/01DE-35');
  });
});

describe('planActivatedEmail', () => {
  const base = {
    planName: 'Solo',
    monthlyAllowance: 100,
    productNoteAllowance: 500,
    maxActiveCompanies: null,
    extraNoteCents: 99,
    cycle: 'monthly' as const,
    amountCents: 5990,
    renewsAt: new Date('2026-07-10T15:00:00Z'),
    method: 'pix-automatico' as const,
    billingUrl: 'https://corvo.tech/app/billing',
  };

  it('tells it as flowing text: plan, limits, extra note, next charge and method', () => {
    const email = planActivatedEmail(base);
    expect(email.subject).toBe('Seu plano Solo já está ativo');
    expect(email.text).toContain(
      'Recebemos seu pagamento e o plano Solo já está ativo na sua conta. Pode seguir emitindo normalmente.',
    );
    expect(email.text).toContain(
      'No Solo você tem 100 notas de serviço e 500 NF-e ou cupons por mês e pode cadastrar quantas empresas precisar. Se uma cota acabar, cada nota avulsa custa R$ 0,99 e vale 1 nota de serviço, ou 10 NF-e ou cupons.',
    );
    expect(email.text).toContain(
      'A próxima cobrança, de R$ 59,90, cai em 10/07/2026 no Pix Automático. Você não precisa fazer nada, ela acontece sozinha.',
    );
    expect(email.html).toContain('href="https://corvo.tech/app/billing"');
    expect(email.text).not.toContain('!');
    expect(email.text).not.toContain('Qualquer dúvida');
  });

  it('names the limit of companies and drops the extra note when there is none', () => {
    const email = planActivatedEmail({
      ...base,
      maxActiveCompanies: 3,
      extraNoteCents: 0,
    });
    expect(email.text).toContain(
      'No Solo você tem 100 notas de serviço e 500 NF-e ou cupons por mês e pode ter até 3 empresas ativas.',
    );
    expect(email.text).not.toContain('Se passar das');
  });

  it('says card for a monthly card subscription', () => {
    const email = planActivatedEmail({ ...base, method: 'card' });
    expect(email.text).toContain('cai em 10/07/2026 no cartão.');
  });

  it('keeps the reassurance but drops the amount when it is unknown', () => {
    const email = planActivatedEmail({ ...base, amountCents: null });
    expect(email.text).toContain(
      'A próxima renovação é em 10/07/2026. Você não precisa fazer nada, ela acontece sozinha.',
    );
  });

  it('does not promise an automatic charge for a single Pix or a prepaid year', () => {
    for (const method of ['pix', 'card'] as const) {
      const email = planActivatedEmail({
        ...base,
        method,
        cycle: 'annual',
      });
      expect(email.text).toContain('O plano vale até 10/07/2026.');
      expect(email.text).not.toContain('ela acontece sozinha');
    }
  });
});

describe('EMAIL_BRAND_NAME', () => {
  const original = process.env.EMAIL_BRAND_NAME;
  afterEach(() => {
    if (original === undefined) delete process.env.EMAIL_BRAND_NAME;
    else process.env.EMAIL_BRAND_NAME = original;
  });

  it('keeps "Corvo" when the variable is absent or empty', () => {
    delete process.env.EMAIL_BRAND_NAME;
    const email = otpEmail({ code: '123456', expiresInMinutes: 10 });
    expect(email.subject).toBe('Seu código de acesso ao Corvo');
    expect(email.text).toContain('entrar no Corvo');
    expect(email.html).toContain('>Corvo</span>');
    process.env.EMAIL_BRAND_NAME = '   ';
    expect(otpEmail({ code: '123456', expiresInMinutes: 10 }).subject).toBe(
      'Seu código de acesso ao Corvo',
    );
  });

  it('shows the configured name in the header and the text', () => {
    process.env.EMAIL_BRAND_NAME = 'Acme Notas';
    const email = welcomeEmail({ name: 'Ana', dashboardUrl: 'https://x.test' });
    expect(email.subject).toBe('Sua conta no Acme Notas está pronta');
    expect(email.text).toContain('Sua conta no Acme Notas está pronta.');
    expect(email.text).toContain('Abrir o Acme Notas');
    expect(email.html).toContain('>Acme Notas</span>');
    expect(email.html).not.toContain('>Corvo</span>');
    expect(email.html).toContain('alt="Corvo"');
  });

  it('escapes the name in the HTML', () => {
    process.env.EMAIL_BRAND_NAME = 'A&B <script>';
    const email = otpEmail({ code: '123456', expiresInMinutes: 10 });
    expect(email.html).toContain('>A&amp;B &lt;script&gt;</span>');
    expect(email.html).not.toContain('<script>');
  });
});

describe('otpEmail for a Pix key', () => {
  it('shows the masked key being confirmed instead of talking about sign-in', () => {
    const email = otpEmail({
      code: '123456',
      expiresInMinutes: 10,
      pixKeyMask: '•••• 4321',
    });
    expect(email.text).toContain('chave Pix •••• 4321');
    expect(email.text).not.toContain('entrar');
    expect(email.subject).toContain('chave Pix');
  });
});

describe('planActivatedEmail for a plan without limit', () => {
  it('says the notes are unlimited and never prices an extra one', () => {
    const email = planActivatedEmail({
      planName: 'Escala',
      monthlyAllowance: 1200,
      productNoteAllowance: null,
      maxActiveCompanies: null,
      extraNoteCents: 99,
      cycle: 'monthly',
      amountCents: 39990,
      renewsAt: new Date('2026-07-10T12:00:00Z'),
      method: 'pix-automatico',
      billingUrl: 'https://corvo.tech/app/billing',
    });
    expect(email.text).toContain(
      'No Escala você tem notas ilimitadas (serviço, produto e cupom)',
    );
    expect(email.text).not.toContain('avulsa');
    expect(email.text).not.toContain('1200');
  });
});
