import { InvoiceSchedule } from '../domain/invoice-schedule';
import { ScheduleEmailNotifier } from './schedule-email.notifier';

const NOW = new Date('2026-11-06T15:00:00Z');
const TENANT = '11111111-1111-4111-8111-111111111111';

function schedule(
  over: { companyId?: string; invoiceInput?: Record<string, unknown> } = {},
) {
  return InvoiceSchedule.create(
    {
      tenantId: TENANT,
      environment: 'live',
      companyId: over.companyId ?? 'c1',
      kind: 'recurring',
      frequency: 'WEEKLY',
      firstOn: '2026-11-09',
      endsOn: null,
      invoiceInput: over.invoiceInput ?? { amount: 150 },
      createdBy: null,
    },
    NOW,
    15,
  );
}
const item = (
  s: InvoiceSchedule,
  code = 'ERROR_QUOTA_EXCEEDED',
  reason = 'Plan quota exceeded',
) => ({ schedule: s, code, reason });
const brl = (value: string) => value.replace(/[\u00a0]/g, ' ');

function build(
  recipients: string[] = ['admin@example.com', 'billing@example.com'],
) {
  const email = {
    enqueueScheduleRetry: jest.fn().mockResolvedValue(undefined),
    enqueueSchedulePaused: jest.fn().mockResolvedValue(undefined),
  };
  const companies = {
    findById: jest.fn((id: string) =>
      id === 'gone'
        ? Promise.reject(new Error('not found'))
        : Promise.resolve({
            legalName: id === 'c1' ? 'Acme Ltda' : 'Beta ME',
            tradeName: undefined,
          }),
    ),
  };
  const notifier = new ScheduleEmailNotifier(
    { emailsFor: jest.fn().mockResolvedValue(recipients) } as never,
    email as never,
    companies as never,
  );
  return { notifier, email, companies };
}

describe('ScheduleEmailNotifier.retryNotice', () => {
  it('sends one e-mail per recipient listing every failed schedule of the workspace', async () => {
    const { notifier, email } = build();
    await notifier.retryNotice(TENANT, [
      item(schedule({ companyId: 'c1', invoiceInput: { amount: 150 } })),
      item(schedule({ companyId: 'c2', invoiceInput: { amount: 90.5 } })),
    ]);
    expect(email.enqueueScheduleRetry).toHaveBeenCalledTimes(2);
    const [first] = email.enqueueScheduleRetry.mock.calls[0] as [
      Record<string, string | number>,
    ];
    expect(first).toMatchObject({ to: 'admin@example.com', count: 2 });
    expect(brl(String(first.schedules))).toBe(
      'Acme Ltda (R$ 150,00); Beta ME (R$ 90,50)',
    );
  });

  it('explains a credit failure in plain words', async () => {
    const { notifier, email } = build();
    await notifier.retryNotice(TENANT, [item(schedule())]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { reason: string },
    ];
    expect(sent.reason).toMatch(/notas disponíveis/);
  });

  it('says each distinct reason once', async () => {
    const { notifier, email } = build();
    await notifier.retryNotice(TENANT, [
      item(schedule(), 'ERROR_VALIDATION', 'Request validation failed'),
      item(schedule(), 'ERROR_VALIDATION', 'Request validation failed'),
    ]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { reason: string },
    ];
    expect(sent.reason).toBe(
      'algum dado da nota ou do cadastro da empresa não passou na conferência. Confira o agendamento e o cadastro da empresa',
    );
  });

  it('a schedule whose total comes from itemized services still shows its amount', async () => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [
      item(
        schedule({
          invoiceInput: {
            services: [
              { description: 'A', quantity: 2, unit_price: 10 },
              { description: 'B', quantity: 1, unit_price: 5.5 },
            ],
          },
        }),
      ),
    ]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { schedules: string },
    ];
    expect(brl(sent.schedules)).toBe('Acme Ltda (R$ 25,50)');
  });

  it('a company that cannot be read is named generically instead of failing the notice', async () => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [item(schedule({ companyId: 'gone' }))]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { schedules: string },
    ];
    expect(brl(sent.schedules)).toBe('sua empresa (R$ 150,00)');
  });

  it('sends nothing when the workspace has no one to tell', async () => {
    const { notifier, email } = build([]);
    await notifier.retryNotice(TENANT, [item(schedule())]);
    expect(email.enqueueScheduleRetry).not.toHaveBeenCalled();
  });
});

describe('ScheduleEmailNotifier: the real billing refusals read in plain Portuguese', () => {
  it.each([
    ['monthly_limit_exceeded', /notas disponíveis/],
    ['ERROR_MONTHLY_LIMIT_EXCEEDED', /notas disponíveis/],
    ['ERROR_QUOTA_EXCEEDED', /notas disponíveis/],
    ['ERROR_INSUFFICIENT_CREDITS', /notas disponíveis/],
    ['daily_limit_exceeded', /limite diário/],
    ['ERROR_DAILY_LIMIT_EXCEEDED', /limite diário/],
    ['plan_blocked', /plano está bloqueado/],
    ['ERROR_PLAN_BLOCKED', /plano está bloqueado/],
  ])('%s', async (code, expected) => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [
      item(schedule(), code, 'Monthly processing limit reached'),
    ]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { reason: string },
    ];
    expect(sent.reason).toMatch(expected);
    expect(sent.reason).not.toMatch(/processing limit/);
  });
});

describe('ScheduleEmailNotifier.paused', () => {
  it('sends one pause e-mail per recipient for that schedule', async () => {
    const { notifier, email } = build();
    await notifier.paused(item(schedule()));
    expect(email.enqueueSchedulePaused).toHaveBeenCalledTimes(2);
    const [sent] = email.enqueueSchedulePaused.mock.calls[0] as [
      Record<string, string>,
    ];
    expect(sent).toMatchObject({
      to: 'admin@example.com',
      companyName: 'Acme Ltda',
    });
    expect(brl(sent.amount)).toBe('R$ 150,00');
    expect(sent.reason).toMatch(/notas disponíveis/);
  });

  it('sends nothing when there is no recipient', async () => {
    const { notifier, email } = build([]);
    await notifier.paused(item(schedule()));
    expect(email.enqueueSchedulePaused).not.toHaveBeenCalled();
  });
});

describe('ScheduleEmailNotifier: certificate failures point to the certificate', () => {
  it.each([
    ['ERROR_CERTIFICATE_EXPIRED', /certificado digital venceu/],
    ['ERROR_CERTIFICATE_NOT_FOUND', /sem certificado digital/],
    ['ERROR_CERTIFICATE_INVALID', /certificado digital não é válido/],
  ])(
    'retry notice for %s sends the customer to the company certificate',
    async (code, expected) => {
      const { notifier, email } = build(['a@example.com']);
      await notifier.retryNotice(TENANT, [
        item(schedule({ companyId: 'c1' }), code, 'Certificate has expired'),
      ]);
      const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
        { reason: string; certificateCompanyId?: string },
      ];
      expect(sent.certificateCompanyId).toBe('c1');
      expect(sent.reason).toMatch(expected);
      expect(sent.reason).not.toMatch(/Certificate has expired/);
    },
  );

  it('keeps billing causes on the billing link and sends certificate causes in their own e-mail', async () => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [
      item(schedule({ companyId: 'c1' }), 'ERROR_QUOTA_EXCEEDED'),
      item(schedule({ companyId: 'c2' }), 'ERROR_CERTIFICATE_EXPIRED', 'x'),
    ]);
    expect(email.enqueueScheduleRetry).toHaveBeenCalledTimes(2);
    const calls = email.enqueueScheduleRetry.mock.calls.map(
      ([arg]) => arg as { certificateCompanyId?: string; count: number },
    );
    expect(calls.find((c) => c.certificateCompanyId === undefined)?.count).toBe(
      1,
    );
    expect(calls.find((c) => c.certificateCompanyId === 'c2')?.count).toBe(1);
  });

  it('several companies with certificate problems go to the companies list', async () => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [
      item(schedule({ companyId: 'c1' }), 'ERROR_CERTIFICATE_EXPIRED', 'x'),
      item(schedule({ companyId: 'c2' }), 'ERROR_CERTIFICATE_EXPIRED', 'x'),
    ]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { certificateCompanyId?: string | null; count: number },
    ];
    expect(sent.count).toBe(2);
    expect(sent.certificateCompanyId).toBeNull();
  });

  it('the pause notice also points to the certificate', async () => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.paused(
      item(schedule({ companyId: 'c1' }), 'ERROR_CERTIFICATE_EXPIRED', 'x'),
    );
    const [sent] = email.enqueueSchedulePaused.mock.calls[0] as [
      { certificateCompanyId?: string; reason: string },
    ];
    expect(sent.certificateCompanyId).toBe('c1');
    expect(sent.reason).toMatch(/certificado digital venceu/);
  });
});

describe('ScheduleEmailNotifier: power of attorney and office certificate causes', () => {
  it('a company without the power of attorney is not told to send a new certificate', async () => {
    const { notifier, email } = build();
    await notifier.retryNotice(TENANT, [
      item(
        schedule({ companyId: 'c1' }),
        'ERROR_NFSE_PROXY_NOT_AUTHORIZED',
        'E0000 x',
      ),
    ]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      {
        reason: string;
        certificateCompanyId?: string;
        certificateLabel?: string;
      },
    ];
    expect(sent.reason).toMatch(/procuração/);
    expect(sent.reason).toMatch(/Portal da Receita/);
    expect(sent.reason).not.toMatch(/Envie um novo certificado/);
    expect(sent.certificateCompanyId).toBe('c1');
    expect(sent.certificateLabel).toBe('Ver a procuração da empresa');
  });

  it('the pause notice for a missing power of attorney has its own wording and button', async () => {
    const { notifier, email } = build();
    await notifier.paused(
      item(schedule({ companyId: 'c1' }), 'NFSE_PROXY_NOT_AUTHORIZED', 'x'),
    );
    const [sent] = email.enqueueSchedulePaused.mock.calls[0] as [
      { reason: string; certificateLabel?: string },
    ];
    expect(sent.reason).toMatch(/procuração/);
    expect(sent.certificateLabel).toBe('Ver a procuração da empresa');
  });

  it('NF-e with an office certificate asks for the own certificate of the company', async () => {
    const { notifier, email } = build();
    await notifier.retryNotice(TENANT, [
      item(schedule(), 'PROXY_CERTIFICATE_NOT_ALLOWED', 'x'),
    ]);
    const [sent] = email.enqueueScheduleRetry.mock.calls[0] as [
      { reason: string; certificateLabel?: string },
    ];
    expect(sent.reason).toMatch(
      /NF-e e NFC-e precisam do certificado digital próprio/,
    );
    expect(sent.reason).not.toMatch(/não é válido para esta empresa/);
    expect(sent.certificateLabel).toBeUndefined();
  });

  it('keeps procuration and certificate causes in separate e-mails', async () => {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [
      item(schedule({ companyId: 'c1' }), 'ERROR_CERTIFICATE_EXPIRED', 'x'),
      item(
        schedule({ companyId: 'c2' }),
        'ERROR_NFSE_PROXY_NOT_AUTHORIZED',
        'x',
      ),
    ]);
    expect(email.enqueueScheduleRetry).toHaveBeenCalledTimes(2);
  });
});

describe('ScheduleEmailNotifier: the e-mail is in Portuguese', () => {
  async function reasons(code: string, reason: string) {
    const { notifier, email } = build(['a@example.com']);
    await notifier.retryNotice(TENANT, [item(schedule(), code, reason)]);
    await notifier.paused(item(schedule(), code, reason));
    const [retry] = email.enqueueScheduleRetry.mock.calls[0] as [
      { reason: string },
    ];
    const [paused] = email.enqueueSchedulePaused.mock.calls[0] as [
      { reason: string },
    ];
    return [retry.reason, paused.reason];
  }

  it.each([
    ['ERROR_VALIDATION', /não passou na conferência/],
    ['ERROR_NFE_VALIDATION_FAILED', /não passou na conferência/],
    ['ERROR_BAD_REQUEST', /não passou na conferência/],
    ['ERROR_COMPANY_NOT_READY', /cadastro da empresa está incompleto/],
    ['ERROR_COMPANY_BLOCKED', /empresa está bloqueada/],
    ['ERROR_COMPANY_NOT_FOUND', /não foi encontrada/],
    ['ERROR_TAX_REGIME_NOT_SUPPORTED', /MEI ou do Simples Nacional/],
  ])('%s reads in Portuguese', async (code, expected) => {
    for (const reason of await reasons(code, 'English API message')) {
      expect(reason).toMatch(expected);
      expect(reason).not.toContain('English');
    }
  });

  it.each([
    [
      'ERROR_STATE_REGISTRATION_NOT_ENABLED',
      'A SEFAZ informa que a inscrição estadual não está habilitada.',
    ],
    ['ERROR_COMPANY_NFE_INCOMPLETE', 'Complete o cadastro da empresa'],
    ['ERROR_UF_NOT_ENABLED', 'NFC-e ainda não disponível para esta UF'],
    ['ERROR_NFE_PRODUCTION_DISABLED', 'NF-e em produção ainda não liberada'],
    ['E0120', 'Rejeição da Receita [E0120]: Inscrição municipal inválida'],
  ])('%s keeps the original message', async (code, message) => {
    expect(await reasons(code, message)).toEqual([message, message]);
  });

  it('an unknown code never leaks the English message', async () => {
    expect(await reasons('ERROR_INTERNAL', 'Item was not saved')).toEqual(
      Array(2).fill(
        'não foi possível emitir, e o motivo está no agendamento, no painel',
      ),
    );
  });
});
