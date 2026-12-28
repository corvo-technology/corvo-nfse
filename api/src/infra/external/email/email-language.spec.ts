import { readMonitorConfig } from '@/modules/monitoring/monitor.config';
import * as monitor from '@/modules/monitoring/monitor.email';
import * as svc from '@/modules/nfe/application/nfe-svc.email';
import * as reachability from '@/modules/portal-reachability/reachability.email';
import * as templates from './email-templates';
import type { RenderedEmail } from './email-templates';
import * as weekly from './weekly-summary-email';

/** Every e-mail goes out in Portuguese only. A new template needs its sample here. */
const url = 'https://exemplo.test/app';
const date = new Date('2027-01-21T12:00:00Z');
const links = { pdf: `${url}/pdf`, xml: `${url}/xml` };
const note = {
  companyName: 'Padaria Aurora',
  customerName: 'Maria',
  amount: 'R$ 10,00',
  number: '1',
  series: '1',
  issueDate: '21/01/2027',
  accessKey: '1'.repeat(44),
  description: 'Consultoria',
  protocol: '123',
};
const delivered = [
  { ...note, links, isTest: false },
  { ...note, links: null, isTest: true },
];
const rows: Array<[string, string]> = [['Nota', '1']];
const company = { companyName: 'Padaria Aurora', companyUrl: url };
const month = { monthLabel: 'janeiro de 2027' };
const rejected = { reason: 'CNPJ inválido.', invoiceUrl: url };
const portal = { nfseNumber: 1, reason: 'Duplicada.', invoiceUrl: url };
const since = '2027-01-21T12:00:00Z';
const until = '2027-01-21T13:30:00Z';

type Samples<M> = {
  [
    K in keyof M as K extends `${string}Email` | `render${string}`
      ? Exclude<K, 'supportEmail'>
      : never
  ]: M[K] extends (...args: infer A) => RenderedEmail ? A[] : never;
};

const email: Samples<typeof templates> = {
  otpEmail: [
    [{ code: '123456', expiresInMinutes: 10 }],
    [{ code: '123456', expiresInMinutes: 10, deletion: true }],
    [{ code: '123456', expiresInMinutes: 10, pixKeyMask: '***123' }],
  ],
  welcomeEmail: [[{ name: 'Maria', dashboardUrl: url }]],
  creditsLowEmail: [
    [
      {
        planName: 'Pro',
        remaining: 2,
        total: 50,
        notes: 'service',
        billingUrl: url,
        daysLeft: 3,
      },
    ],
  ],
  scheduleRetryEmail: [
    [
      {
        count: 2,
        schedules: 'Padaria Aurora',
        reason: 'o limite diário de emissão foi atingido',
        billingUrl: url,
        schedulesUrl: url,
      },
    ],
  ],
  schedulePausedEmail: [
    [
      {
        companyName: 'Padaria Aurora',
        amount: 'R$ 10,00',
        reason: 'o certificado digital venceu',
        schedulesUrl: url,
        certificateUrl: url,
      },
    ],
  ],
  nfseDocumentsReadyEmail: delivered.map((input) => [input]),
  nfeAuthorizedEmail: delivered.map((input) => [input]),
  nfceAuthorizedEmail: delivered.map((input) => [input]),
  creditsAddedEmail: [[{ units: 5, billingUrl: url }]],
  planActivatedEmail: (['pix', 'pix-automatico', 'card'] as const).flatMap(
    (method) =>
      (['monthly', 'annual'] as const).map(
        (cycle): [Parameters<typeof templates.planActivatedEmail>[0]] => [
          {
            planName: 'Pro',
            monthlyAllowance: 50,
            productNoteAllowance: 500,
            maxActiveCompanies: 2,
            extraNoteCents: 90,
            cycle,
            amountCents: 4900,
            renewsAt: date,
            method,
            billingUrl: url,
          },
        ],
      ),
  ),
  invoiceRejectedEmail: [[rejected]],
  invoiceRejectedHelpEmail: [[rejected]],
  firstInvoiceEmail: [
    [{ customerEmailed: true, integrationsUrl: url }],
    [{ customerEmailed: false, integrationsUrl: url }],
  ],
  monthlySummaryEmail: [
    [
      {
        ...month,
        count: 3,
        total: 'R$ 30,00',
        topCustomers: ['Maria'],
        rejected: 1,
        creditsRemaining: { services: 4, products: 500 },
        hasAccountant: false,
        accountantUrl: url,
      },
    ],
  ],
  paymentPendingEmail: [[{ what: '10 notas', billingUrl: url }]],
  integrationSaleNeedsAttentionEmail: [
    [
      {
        platform: 'Hotmart',
        amount: 'R$ 10,00',
        date: '21/01/2027',
        buyerName: 'Maria',
        reasonTitle: 'Falta o CPF.',
        reasonAction: 'Complete os dados.',
        saleUrl: url,
        pendingCount: 2,
      },
    ],
  ],
  integrationSalesDigestEmail: [[{ count: 9, listUrl: url }]],
  apiKeyCreatedEmail: [[{ name: 'loja', keysUrl: url }]],
  mcpConnectedEmail: [[{ clientName: 'Claude', connectionsUrl: url }]],
  creditsExhaustedEmail: [[{ notes: 'service', billingUrl: url }]],
  workspaceLimitReachedEmail: [[{ workspaceName: 'Cliente A', url }]],
  workspaceLimitRequestedEmail: [[{ workspaceName: null, url }]],
  paymentFailedEmail: [[{ billingUrl: url }]],
  subscriptionCanceledEmail: [[{ billingUrl: url }]],
  memberInvitedEmail: [
    [{ name: 'Maria', role: 'admin', inviterName: 'João', acceptUrl: url }],
    [{ role: 'viewer', acceptUrl: url }],
  ],
  memberJoinedEmail: [
    [
      {
        name: 'Maria',
        email: 'maria@exemplo.test',
        role: 'billing',
        membersUrl: url,
      },
    ],
  ],
  certificateExpiringEmail: ([30, 0] as const).flatMap((stage) =>
    (['company', 'proxy'] as const).map(
      (purpose): [Parameters<typeof templates.certificateExpiringEmail>[0]] => [
        {
          companyNames: ['Padaria Aurora'],
          stage,
          validUntil: '21/01/2027',
          certificateUrl: url,
          purpose,
          holderName: 'João',
        },
      ],
    ),
  ),
  invoiceCancelledOnPortalEmail: [[portal]],
  invoiceRejectedByTakerEmail: [[portal]],
  invoiceBlockedOnPortalEmail: [[{ nfseNumber: null, invoiceUrl: url }]],
  nfceContingencyDeadlineEmail: [
    [{ number: 1, deadline: '21/01/2027', documentUrl: url }],
  ],
  webhookDeliveryFailedEmail: [
    [{ eventType: 'invoice.authorized', webhooksUrl: url }],
  ],
  pixExpiredEmail: [[{ billingUrl: url }]],
  paymentMismatchEmail: [[{ billingUrl: url }]],
  accountantPackageEmail: [
    [
      {
        ...month,
        companyName: 'Padaria Aurora',
        companyTaxId: '11222333000181',
        count: 3,
        total: 'R$ 30,00',
        downloadUrl: url,
        expiresOn: '18/02/2027',
      },
    ],
  ],
  accountantWelcomeEmail: [
    [{ companyName: 'Padaria Aurora', companyTaxId: '11222333000181' }],
  ],
  accountantPackageEmptyEmail: [[{ ...company, ...month }]],
  accountantPackageTooLargeEmail: [
    [{ ...company, ...month, count: 900, limit: 500 }],
  ],
  accountantPackageFailedEmail: [[{ ...company, ...month }]],
  manualReviewWarningEmail: [
    [
      {
        notes: [{ label: 'NFS-e 1', url, reason: 'Sem resposta.' }],
        more: 2,
        final: true,
      },
    ],
  ],
  manualReviewOpsEmail: [[{ tenantId: 't1', count: 2, final: false, rows }]],
  meiLimitEmail: ([80, 100] as const).map((level) => [
    {
      level,
      companyName: 'Padaria Aurora',
      year: 2027,
      billed: 'R$ 70.000,00',
      limit: 'R$ 81.000,00',
      difference: 'R$ 11.000,00',
      over: level === 100,
      tolerance: 'R$ 97.200,00',
      percent: '86%',
      url,
    },
  ]),
  deletionNoticeEmail: (
    ['requested', 'reminder', 'completed'] as const
  ).flatMap((kind) =>
    (['workspace', 'account'] as const).map(
      (target): [templates.DeletionNoticeInput] => [
        {
          kind,
          target,
          workspaceName: 'Cliente A',
          scheduledAt: date,
          settingsUrl: url,
        },
      ],
    ),
  ),
};

const weeklySamples: Samples<typeof weekly> = {
  weeklySummaryEmail: [
    [
      {
        name: 'Maria',
        weekLabel: '15/01 – 21/01',
        attention: [{ text: '1 nota rejeitada', url }],
        dashboardUrl: url,
        unsubscribeUrl: url,
        stats: {
          count: 1,
          total: 'R$ 10',
          countChange: { kind: 'none' },
          valueChange: { kind: 'none' },
          byType: [{ label: 'Serviço', count: 1, total: 'R$ 10,00' }],
          byCompany: [{ name: 'Padaria', count: 1, total: 'R$ 10,00' }],
          topCustomers: [{ name: 'João', total: 'R$ 10,00' }],
        },
      },
    ],
    [
      {
        name: '',
        weekLabel: '15/01 – 21/01',
        attention: [],
        dashboardUrl: url,
        unsubscribeUrl: url,
      },
    ],
  ],
};

const incident = {
  code: 'nota_travada',
  targetKey: 'geral',
  ids: ['a'],
  count: 2,
  since: date,
} as const;
const config = readMonitorConfig({ get: () => undefined } as never);
const monitorSamples: Samples<typeof monitor> = {
  renderAlert: [[{ ...incident, ids: ['a'] }, config]],
  renderResolved: [[{ ...incident, ids: ['a'] }, config, date]],
  renderDigest: [[[{ ...incident, ids: ['a'] }], config]],
};

const proxy = { proxy: 'proxy.exemplo.test:3128', since };
const reachabilitySamples: Samples<typeof reachability> = {
  portalDownEmail: (
    [
      'gov_unreachable_from_us',
      'no_internet',
      'portal_down',
      'emission_failures',
    ] as const
  ).map((health) => [
    {
      health,
      since,
      waitingNotes: null,
      egressIp: '203.0.113.1',
      failedProbes: ['www.gov.br'],
    },
  ]),
  portalRecoveredEmail: [[{ health: 'portal_down', since, until }]],
  proxyInUseEmail: [true, false, undefined].map((works) => [
    { ...proxy, works },
  ]),
  proxyBackToDirectEmail: [[{ ...proxy, until }]],
  proxyBrokenEmail: [[proxy]],
  proxyRecoveredEmail: [[{ ...proxy, until }]],
};

const svcInput = { uf: 'SP', tpAmb: 1 as const, authority: 'SVCAN' };
const svcSamples: Samples<typeof svc> = {
  svcEnteredEmail: [[svcInput]],
  svcExitedEmail: [[svcInput], [{ ...svcInput, by: 'Maria' }]],
};

const MODULES = [
  [templates, email],
  [weekly, weeklySamples],
  [monitor, monitorSamples],
  [reachability, reachabilitySamples],
  [svc, svcSamples],
] as const;

/** Common English words that are not Portuguese ones, and the " / " that used to join both. */
const BILINGUAL =
  / \/ |(?<!\p{L})(the|and|you|your|this|that|with|will|was|were|are|is|of|to|not|can|if|until|enter|code|deleted?|deletion|request(ed)?|usage|see|undo(ing)?|download|which)(?!\p{L})/iu;

/** What the person reads: subject, plain text and the text of the HTML, without addresses. */
function visible({ subject, text, html }: RenderedEmail): string {
  const shown = html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return [subject, text, shown]
    .join('\n')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/invoice\.authorized/g, ' ');
}

describe('e-mails are in Portuguese only', () => {
  it.each(MODULES)('has a sample for every template', (module, samples) => {
    const found = Object.keys(module).filter(
      (name) => /Email$|^render/.test(name) && name !== 'supportEmail',
    );
    expect(Object.keys(samples).sort()).toEqual(found.sort());
  });

  const cases = MODULES.flatMap(([module, samples]) =>
    Object.entries(samples).flatMap(([name, inputs]) =>
      (inputs as unknown[][]).map((args, index) => {
        const render = (module as Record<string, unknown>)[name] as (
          ...input: unknown[]
        ) => RenderedEmail;
        return [name, index, () => render(...args)] as const;
      }),
    ),
  );

  it.each(cases)('%s #%i', (_, __, render) => {
    expect(BILINGUAL.exec(visible(render()))?.[0]).toBeUndefined();
  });
});
