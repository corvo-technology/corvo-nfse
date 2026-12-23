import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AuthContext } from '@/modules/auth/auth-context';
import type { RedisService } from '@/infra/redis/redis.service';
import { InvoiceSchedule } from '@/modules/invoice-schedule/domain/invoice-schedule';
import { ScheduleService } from '@/modules/invoice-schedule/application/schedule.service';
import { Invoice } from '@/modules/invoice/domain/invoice';
import { FiscalValidationError } from '@/shared/fiscal/fiscal-validation-error';
import { TOOL_ANNOTATIONS } from '../tool-annotations';
import { createAccountantPackageSendHandler } from './accountant-package-send.tool';
import { createCertificateReplaceHandler } from './certificate-proxy.tools';
import {
  certificateUploadNeedsConfirmation,
  createCertificateUploadHandler,
} from './certificate-upload.tool';
import { createCompanyCreateBatchHandler } from './company-create-batch.tool';
import {
  CONFIRMATION_POLICIES,
  UNCONFIRMED_DESTRUCTIVE_TOOLS,
  withConfirmation,
  type ConfirmationCheck,
} from './confirmation-gate';
import { ConfirmationStore } from './confirmation-store';
import { createCreditsPurchaseHandler } from './credits-purchase.tool';
import { createCustomerDeleteHandler } from './customer.tools';
import { createImportEmitHandler } from './import.tools';
import {
  createNfeCorrectHandler,
  createNfeInutilizeHandler,
  createNfeRepeatHandler,
} from './nfe.tools';
import { createNfseCancelHandler } from './nfse-cancel.tool';
import {
  createNfseEmailResendHandler,
  nfseEmailResendNeedsConfirmation,
} from './nfse-email-resend.tool';
import { createNfseIssueBatchHandler } from './nfse-issue-batch.tool';
import { createNfseIssueHandler } from './nfse-issue.tool';
import { createNfseRepeatHandler } from './nfse-repeat.tool';
import { createNfseReviewHandler } from './nfse-review.tool';
import { createNfseSubstituteHandler } from './nfse-substitute.tool';
import {
  createScheduleCancelHandler,
  createScheduleResumeHandler,
  createScheduleUpdateHandler,
} from './schedule.tools';
import { createWorkspaceSettingsUpdateHandler } from './workspace-settings-update.tool';
import {
  createReferralLinkHandler,
  createReferralPayoutRequestHandler,
} from './referral.tools';
import {
  createTeamInvitationCancelHandler,
  createTeamInviteHandler,
  createTeamMemberRemoveHandler,
  createTeamMemberRoleUpdateHandler,
  createWorkspaceCreateHandler,
  createWorkspaceRenameHandler,
} from './workspace.tools';

const url =
  process.env.RATE_LIMIT_TEST_REDIS_URL ?? process.env.AUTH_TEST_REDIS_URL;
if (url && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
  throw new Error('Confirmation tests require a local Redis');
const describeRedis = url ? describe : describe.skip;

const TENANT = '11111111-1111-4111-8111-111111111111';
const ID = '22222222-2222-4222-8222-222222222222';
const COMPANY = '33333333-3333-4333-8333-333333333333';
const live = {
  tenantId: TENANT,
  activeTenantId: TENANT,
  authUserId: 'user-1',
  mcpConnectionId: 'connection-1',
  executionEnvironment: 'live',
} as unknown as AuthContext;

type Args = Record<string, unknown>;
type Handler = (params: unknown, ctx: AuthContext) => Promise<unknown>;

interface Scenario {
  handler: Handler;
  required?: ConfirmationCheck;
  args: Args;
  /** Called once when, and only when, the thing is really done. */
  done: jest.Mock;
}

type Answer = {
  status?: string;
  message: string;
  confirmation_token?: string;
  preview?: Record<string, unknown>;
};

/** The data behind the tools: a test changes it between the preview and the confirmation. */
function world() {
  return {
    defaultServiceCode: '010101',
    customerEmail: 'ana@example.com',
    rows: [
      { line: 2, data: { companyId: COMPANY, amount: 10 } },
      { line: 3, data: { companyId: COMPANY, amount: 20 } },
    ],
  };
}
type World = ReturnType<typeof world>;

const MEMBER = {
  id: ID,
  name: 'Bia',
  email: 'bia@example.com',
  role: 'developer',
  isSelf: false,
};
const limiter = { check: async () => ({ allowed: true }) };
const users = {
  findById: async () => ({ id: 'user-1', email: 'ana@example.com' }),
};
const referralDeps = (referrals: Record<string, unknown>) =>
  ({
    referrals,
    users,
    limiter,
    urls: { dashboardOrigin: () => 'https://app.example.com' },
  }) as never;
/** Every service of the workspace tools, as far as one scenario needs it. */
const workspaceDeps = (service: Record<string, unknown>) =>
  ({
    workspaces: service,
    memberships: { workspaceName: async () => 'Matriz' },
    members: service,
    invitations: service,
    users,
    limiter,
  }) as never;

const companiesOf = (data: World) => {
  const company = () => ({
    id: COMPANY,
    taxId: '11222333000181',
    legalName: 'Empresa Teste LTDA',
    toSnapshot: () => ({
      id: COMPANY,
      taxId: '11222333000181',
      legalName: 'Empresa Teste LTDA',
      municipalityCode: '3550308',
      defaultServiceCode: data.defaultServiceCode,
    }),
  });
  return {
    findById: jest.fn(async () => company()),
    findByTaxId: jest.fn(async () => company()),
    listPage: jest.fn(async () => ({ data: [company()] })),
  };
};

/** A new object with a new id on every call, as the real preparation gives. */
const invoiceFrom = (data: World, dto: Args = {}) => {
  const service = (dto.service ?? {}) as Args;
  return Invoice.create(
    {
      environment: 'live',
      companyId: COMPANY,
      customer: {
        taxId: '52998224725',
        name: 'Ana',
        email: data.customerEmail,
      },
      service: {
        description: 'Consultoria',
        code: (service.code as string) ?? data.defaultServiceCode,
        municipalityCode: '3550308',
      },
      amount: (dto.amount as number) ?? 100,
      competenceDate: new Date(
        (dto.competenceDate as string) ?? '2027-01-10T00:00:00Z',
      ),
    } as never,
    TENANT,
  );
};

const emitterOf = (data: World, done: jest.Mock) => ({
  preview: jest.fn(async (dto: unknown) => ({
    kind: 'invoice' as const,
    invoice: invoiceFrom(data, dto as Args),
    replay: false,
  })),
  emit: jest.fn(async (dto: unknown) => {
    done(dto);
    return {
      kind: 'invoice' as const,
      invoice: invoiceFrom(data, dto as Args),
    };
  }),
});

/** The real schedule service over one schedule kept in memory. */
function schedules(status: 'active' | 'paused', done: jest.Mock) {
  const schedule = InvoiceSchedule.create(
    {
      tenantId: TENANT,
      environment: 'live',
      companyId: COMPANY,
      kind: 'recurring',
      frequency: 'MONTHLY',
      firstOn: '2099-01-09',
      endsOn: null,
      invoiceInput: {
        companyId: COMPANY,
        amount: 100,
        customer: { name: 'Ana', taxId: '52998224725' },
        service: { description: 'Consultoria' },
      },
      createdBy: null,
    },
    new Date('2099-01-01T12:00:00Z'),
    31,
  );
  if (status === 'paused') schedule.pause();
  let stored = schedule.props;
  const service = new ScheduleService(
    {
      findById: async () => InvoiceSchedule.restore(stored),
      save: async (next: InvoiceSchedule) => {
        stored = next.props;
        done();
      },
      countActive: async () => 0,
    } as never,
    {
      prepareEmissionInEnvironment: async () => ({
        invoice: { companyId: COMPANY },
      }),
    } as never,
    31,
    { execute: (work: () => unknown) => work() } as never,
    { record: async () => undefined },
    {} as never,
  );
  return { service, id: stored.id };
}

const nfeOf = (done: jest.Mock) => {
  const note = {
    id: ID,
    type: 'nfe',
    companyId: COMPANY,
    status: 'authorized',
    series: 1,
    number: 7,
    totals: { vNF: '50.00' },
    recipient: { name: 'Ana', email: 'ana@example.com' },
  };
  const routes = {
    type: 'nfe',
    get: async () => note,
    validate: async () => ({ valid: true }),
    repeatDraft: async () => ({
      companyId: COMPANY,
      recipient: note.recipient,
      items: [{ description: 'Item', quantity: 1, unitPrice: 50 }],
      payments: [{ tPag: '17', amount: 50 }],
    }),
    repeat: async () => {
      done();
      return { id: ID, status: 'queued' };
    },
    correct: async () => {
      done();
      return { id: 'event-1' };
    },
    createInutilization: async () => {
      done();
      return { id: 'inutilization-1' };
    },
  };
  const run = async (
    _ctx: unknown,
    _permission: unknown,
    work: (r: unknown, call: unknown) => unknown,
  ) => work(routes, {});
  return {
    run,
    runOwned: (
      ctx: unknown,
      permission: unknown,
      _id: string,
      work: (r: unknown, call: unknown) => unknown,
    ) => run(ctx, permission, work),
    withSettings: async () => {
      throw new Error('not needed here');
    },
  } as never;
};

const SCENARIOS: Record<string, (data: World) => Scenario> = {
  accountant_package_send: (data) => {
    const done = jest.fn(async () => 'sent');
    return {
      done,
      args: { company_id: COMPANY, month: '2027-01' },
      handler: createAccountantPackageSendHandler(
        companiesOf(data) as never,
        {
          getSettings: async () => ({ email: 'contador@example.com' }),
          sendNow: done,
        } as never,
        { summary: async () => ({ count: 3, limit: 500 }) } as never,
      ),
    };
  },
  certificate_replace: () => {
    const view = {
      id: ID,
      holderName: 'Holder',
      holderKind: 'cnpj',
      validFrom: new Date('2026-01-01'),
      validUntil: new Date('2099-01-01'),
      status: 'active',
      companiesCount: 2,
    };
    const done = jest.fn(async () => ({
      certificate: view,
      movedCompanies: 2,
      holderChanged: false,
    }));
    return {
      done,
      args: { certificate_id: ID, pfx_base64: 'cGZ4', password: 'x' },
      handler: createCertificateReplaceHandler({
        getProxy: async () => view,
        checkProxyReplacement: async () => ({
          holderName: 'Holder',
          holderKind: 'cnpj',
          validUntil: view.validUntil,
          holderChanged: false,
        }),
        replaceProxy: done,
      } as never),
    };
  },
  certificate_upload: (data) => {
    const certificate = {
      subject: 'CN=EMPRESA TESTE LTDA',
      validUntil: new Date('2099-01-01'),
    };
    const done = jest.fn(async () => certificate);
    const certificates = {
      listByCompany: async () => [certificate],
      upload: done,
      uploadProxy: jest.fn(),
    } as never;
    const companies = companiesOf(data) as never;
    return {
      done,
      args: { tax_id: '11222333000181', pfx_base64: 'cGZ4', password: 'x' },
      handler: createCertificateUploadHandler(companies, certificates),
      required: certificateUploadNeedsConfirmation(companies, certificates),
    };
  },
  company_create_batch: () => {
    const done = jest.fn(async () => ({
      created: 1,
      exists: 0,
      errors: 0,
      results: [],
    }));
    return {
      done,
      args: { items: [{ cnpj: '11222333000181' }] },
      handler: createCompanyCreateBatchHandler({
        batch: {
          preview: async () => ({
            willCreate: 1,
            exists: 0,
            errors: 0,
            rows: [{ cnpj: '11222333000181', status: 'will_create' }],
          }),
          create: done,
        } as never,
        requireCertificateView: async () => undefined,
        rateLimit: async () => true,
      }),
    };
  },
  credits_purchase: (data) => {
    const done = jest.fn(async () => ({ url: 'https://example.com/pay' }));
    return {
      done,
      args: { units: 100, method: 'card' },
      handler: createCreditsPurchaseHandler(
        { start: done } as never,
        companiesOf(data) as never,
      ),
    };
  },
  customer_delete: () => {
    const done = jest.fn(async () => true);
    return {
      done,
      args: { tax_id: '52998224725' },
      handler: createCustomerDeleteHandler({
        find: async () => ({
          id: ID,
          taxId: '52998224725',
          name: 'Ana',
          email: null,
        }),
        remove: done,
      } as never),
    };
  },
  import_emit: (data) => {
    const view = {
      id: ID,
      environment: 'live',
      fileName: 'n.csv',
      status: 'ready',
      companyId: null,
      counters: {
        valid: 2,
        awaitingCredits: 0,
        validAmount: 30,
        awaitingAmount: 0,
        invalid: 0,
      },
      unknownColumns: [],
      createdAt: new Date('2027-01-01'),
    };
    const done = jest.fn(async () => view);
    return {
      done,
      args: { import_id: ID },
      handler: createImportEmitHandler(
        { emit: done } as never,
        {
          get: async () => view,
          listRows: async (
            _t: string,
            _e: string,
            _id: string,
            query: { status?: string },
          ) => ({
            items: query.status === 'valid' ? data.rows : [],
            nextCursor: null,
          }),
        } as never,
        companiesOf(data) as never,
      ),
    };
  },
  nfe_correct: (data) => {
    const done = jest.fn();
    return {
      done,
      args: { invoice_id: ID, correction: 'Endereco de entrega corrigido' },
      handler: createNfeCorrectHandler(nfeOf(done), companiesOf(data) as never),
    };
  },
  nfe_inutilize: () => {
    const done = jest.fn();
    return {
      done,
      args: {
        company_id: COMPANY,
        series: 1,
        start: 5,
        end: 6,
        justification: 'Numeros pulados por erro',
      },
      handler: createNfeInutilizeHandler(nfeOf(done)),
    };
  },
  nfe_repeat: (data) => {
    const done = jest.fn();
    return {
      done,
      args: { invoice_id: ID },
      handler: createNfeRepeatHandler(nfeOf(done), companiesOf(data) as never),
    };
  },
  nfse_cancel: (data) => {
    const done = jest.fn(async () => ({
      id: ID,
      status: 'cancelled',
      cancelledAt: null,
    }));
    const note = invoiceFrom(data);
    return {
      done,
      args: {
        invoice_id: ID,
        reason: 'other',
        description: 'Servico nao foi prestado',
      },
      handler: createNfseCancelHandler({
        findById: async () => note,
        cancel: done,
      } as never),
    };
  },
  nfse_email_resend: (data) => {
    const done = jest.fn(async () => ({ emailId: 'e1', status: 'queued' }));
    const note = invoiceFrom(data);
    const invoices = {
      findById: async () => note,
      requestEmail: done,
    } as never;
    return {
      done,
      args: { invoice_id: ID, email: 'outro@example.com' },
      handler: createNfseEmailResendHandler(invoices),
      required: nfseEmailResendNeedsConfirmation(invoices),
    };
  },
  nfse_issue: (data) => {
    const done = jest.fn();
    return {
      done,
      args: { company_id: COMPANY, amount: 100 },
      handler: createNfseIssueHandler(
        emitterOf(data, done),
        companiesOf(data) as never,
      ),
    };
  },
  nfse_issue_batch: (data) => {
    const done = jest.fn(async () => ({
      results: [
        { index: 0, status: 'accepted', invoice: invoiceFrom(data) },
        { index: 1, status: 'accepted', invoice: invoiceFrom(data) },
      ],
    }));
    return {
      done,
      args: {
        invoices: [
          { company_id: COMPANY, amount: 10 },
          { company_id: COMPANY, amount: 20 },
        ],
      },
      handler: createNfseIssueBatchHandler({
        resolveItem: async (dto: unknown) => ({
          ok: true,
          invoice: invoiceFrom(data, dto as Args),
          replay: false,
        }),
        emitBatch: done,
      } as never),
    };
  },
  nfse_repeat: (data) => {
    const done = jest.fn();
    const source = invoiceFrom(data);
    return {
      done,
      args: { invoice_id: ID },
      handler: createNfseRepeatHandler(
        emitterOf(data, done),
        { findByIdAndTenantId: async () => source } as never,
        companiesOf(data) as never,
      ),
    };
  },
  nfse_review: () => {
    const done = jest.fn(async () => [{ id: ID, outcome: 'accepted' }]);
    const note = {
      status: 'manual_review',
      toJSON: () => ({ id: ID, status: 'manual_review', amount: 100 }),
    };
    return {
      done,
      args: { invoice_id: ID, action: 'retry' },
      handler: createNfseReviewHandler(
        { apply: done } as never,
        { findByIdAndTenantId: async () => note } as never,
      ),
    };
  },
  nfse_substitute: (data) => {
    const done = jest.fn(async () => ({
      id: ID,
      status: 'queued',
      substitutesInvoiceId: ID,
    }));
    const note = invoiceFrom(data);
    return {
      done,
      args: { invoice_id: ID, description: 'Descricao do servico errada' },
      handler: createNfseSubstituteHandler({ substitute: done } as never, {
        findById: async () => note,
      }),
    };
  },
  schedule_cancel: (data) => {
    const done = jest.fn();
    const { service, id } = schedules('active', done);
    return {
      done,
      args: { schedule_id: id },
      handler: createScheduleCancelHandler(service, companiesOf(data) as never),
    };
  },
  schedule_resume: (data) => {
    const done = jest.fn();
    const { service, id } = schedules('paused', done);
    return {
      done,
      args: { schedule_id: id },
      handler: createScheduleResumeHandler(service, companiesOf(data) as never),
    };
  },
  schedule_update: (data) => {
    const done = jest.fn();
    const { service, id } = schedules('active', done);
    return {
      done,
      args: { schedule_id: id, amount: 250 },
      handler: createScheduleUpdateHandler(service, companiesOf(data) as never),
    };
  },
  workspace_settings_update: () => {
    const state = {
      proxyMode: false,
      defaultDpsSeries: null,
      effectiveDefaultDpsSeries: '1',
      proxyModeAvailable: true,
    };
    const done = jest.fn(async () => ({ ...state, proxyMode: true }));
    return {
      done,
      args: { proxy_mode: true },
      handler: createWorkspaceSettingsUpdateHandler({
        get: async () => state,
        check: async () => ({ patch: {} }),
        update: done,
      } as never),
    };
  },
  referral_link_create: () => {
    const done = jest.fn(async () => ({ code: 'ABC23456' }));
    return {
      done,
      args: { terms_version: 'v1' },
      handler: createReferralLinkHandler(
        referralDeps({
          summary: async () => ({
            code: null,
            rules: { termsVersion: 'v1' },
          }),
          acceptAndGetCode: done,
        }),
      ),
    };
  },
  referral_payout_request: () => {
    const done = jest.fn(async () => ({ id: ID, status: 'requested' }));
    return {
      done,
      args: { challenge_id: ID, code: '123456' },
      handler: createReferralPayoutRequestHandler(
        referralDeps({
          previewPayout: async () => ({
            amountCents: 5000,
            pixKeyMask: '•••• 4725',
          }),
          requestPayout: done,
        }),
      ),
    };
  },
  workspace_create: () => {
    const done = jest.fn(async () => ({ id: ID, name: 'Filial' }));
    return {
      done,
      args: { name: 'Filial' },
      handler: createWorkspaceCreateHandler(
        workspaceDeps({ assertCanCreate: async () => {}, create: done }),
      ),
    };
  },
  workspace_rename: () => {
    const done = jest.fn(async () => ({ id: TENANT, name: 'Filial' }));
    return {
      done,
      args: { name: 'Filial' },
      handler: createWorkspaceRenameHandler(workspaceDeps({ rename: done }), {
        listActiveWithEstablishmentByAuthUserAndProduct: async () => [],
      }),
    };
  },
  team_invite: () => {
    const done = jest.fn(async () => ({ id: ID }));
    return {
      done,
      args: { email: 'bia@example.com', name: 'Bia', role: 'viewer' },
      handler: createTeamInviteHandler(
        workspaceDeps({
          checkInvite: async () => ({
            email: 'bia@example.com',
            pending: null,
          }),
          invite: done,
        }),
      ),
    };
  },
  team_member_role_update: () => {
    const done = jest.fn(async () => ({ id: ID, role: 'viewer' }));
    return {
      done,
      args: { member_id: ID, role: 'viewer' },
      handler: createTeamMemberRoleUpdateHandler(
        workspaceDeps({ checkTarget: async () => MEMBER, changeRole: done }),
      ),
    };
  },
  team_member_remove: () => {
    const done = jest.fn(async () => undefined);
    return {
      done,
      args: { member_id: ID },
      handler: createTeamMemberRemoveHandler(
        workspaceDeps({ checkTarget: async () => MEMBER, removeMember: done }),
      ),
    };
  },
  team_invitation_cancel: () => {
    const done = jest.fn(async () => undefined);
    return {
      done,
      args: { invitation_id: ID },
      handler: createTeamInvitationCancelHandler(
        workspaceDeps({
          listOpen: async () => [
            { id: ID, email: 'bia@example.com', role: 'viewer' },
          ],
          revoke: done,
        }),
      ),
    };
  },
};

describe('confirmation policy of the destructive tools', () => {
  it('every destructive tool confirms or is a listed exception', () => {
    const uncovered = Object.entries(TOOL_ANNOTATIONS)
      .filter(([, annotations]) => annotations.destructiveHint)
      .map(([name]) => name)
      .filter(
        (name) =>
          !CONFIRMATION_POLICIES[name] &&
          !UNCONFIRMED_DESTRUCTIVE_TOOLS.has(name),
      );

    expect(uncovered).toEqual([]);
  });

  it('every tool with a policy has a scenario below', () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(
      Object.keys(CONFIRMATION_POLICIES).sort(),
    );
  });
});

describeRedis('confirmation of each tool (real Redis)', () => {
  const prefix = `test-${randomUUID()}`;
  let client: Redis;
  let store: ConfirmationStore;
  beforeAll(async () => {
    client = new Redis(url!, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await client.connect();
    store = new ConfirmationStore(
      { getClient: () => client } as unknown as RedisService,
      { get: () => prefix } as unknown as ConfigService,
    );
  });
  afterAll(async () => {
    const keys = await client.keys(`${prefix}:*`);
    if (keys.length) await client.del(...keys);
    await client.quit();
  });
  afterEach(() => jest.useRealTimers());

  function setup(name: string, data = world()) {
    const scenario = SCENARIOS[name](data);
    const call = withConfirmation(
      name,
      CONFIRMATION_POLICIES[name],
      store,
      scenario.handler,
      scenario.required,
    );
    const preview = async (args: Args = scenario.args) =>
      (await call(args, live)) as Answer;
    const confirm = async (token?: string, args: Args = scenario.args) =>
      (await call(
        { ...args, confirm: true, confirmation_token: token },
        live,
      )) as Answer;
    return { ...scenario, data, call, preview, confirm };
  }

  it.each(Object.keys(CONFIRMATION_POLICIES))(
    '%s: confirming right after the preview, with nothing changed, executes once',
    async (name) => {
      const tool = setup(name);
      const shown = await tool.preview();
      expect(shown.status).toBe('preview');
      expect(tool.done).not.toHaveBeenCalled();

      await tool.confirm(shown.confirmation_token);

      expect(tool.done).toHaveBeenCalledTimes(1);
    },
  );

  const expectNewPreview = async (
    tool: ReturnType<typeof setup>,
    change: () => void,
  ) => {
    const shown = await tool.preview();
    change();

    const answer = await tool.confirm(shown.confirmation_token);

    expect(tool.done).not.toHaveBeenCalled();
    expect(answer.status).toBe('preview');
    expect(answer.message).toContain('changed since the preview');
    expect(answer.confirmation_token).not.toBe(shown.confirmation_token);
    await tool.confirm(answer.confirmation_token);
    expect(tool.done).toHaveBeenCalledTimes(1);
  };

  it('does not issue an import with a line changed after the preview', async () => {
    const tool = setup('import_emit');
    await expectNewPreview(tool, () => {
      // Same number of rows and same total.
      tool.data.rows = [
        { line: 2, data: { companyId: COMPANY, amount: 20 } },
        { line: 3, data: { companyId: COMPANY, amount: 10 } },
      ];
    });
  });

  it.each(['nfse_issue', 'nfse_issue_batch', 'nfse_repeat'])(
    '%s: asks again when the month turned and no competence was given',
    async (name) => {
      jest.useFakeTimers({
        doNotFake: [
          'nextTick',
          'setImmediate',
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'queueMicrotask',
        ],
      });
      jest.setSystemTime(new Date('2027-01-31T15:00:00Z'));
      const tool = setup(name);
      await expectNewPreview(tool, () =>
        jest.setSystemTime(new Date('2027-02-01T15:00:00Z')),
      );
    },
  );

  it.each(['nfse_issue', 'nfse_issue_batch', 'import_emit', 'schedule_resume'])(
    '%s: asks again when a company default changed',
    async (name) => {
      const tool = setup(name);
      await expectNewPreview(tool, () => {
        tool.data.defaultServiceCode = '020202';
      });
    },
  );

  it('shows the fields a schedule change touches, before and after', async () => {
    const tool = setup('schedule_update');

    const { preview } = await tool.preview();

    expect(preview).toMatchObject({
      changes: [{ field: 'amount', before: 100, after: 250 }],
      after: { next_run_on: '2099-01-09', customer: { name: 'Ana' } },
    });
  });

  it('shows what a resumed schedule will issue and when', async () => {
    const { preview } = await setup('schedule_resume').preview();

    expect(preview).toMatchObject({
      customer: { name: 'Ana' },
      amount: 100,
      frequency: 'MONTHLY',
      next_run_on: expect.any(String),
    });
  });

  it('gives no new token when a spent one has no result', async () => {
    const tool = setup('nfse_cancel');
    tool.done.mockRejectedValueOnce(new Error('connection lost'));
    const shown = await tool.preview();
    await expect(tool.confirm(shown.confirmation_token)).rejects.toThrow(
      'connection lost',
    );

    const again = await tool.confirm(shown.confirmation_token);
    // Nor with other arguments.
    const other = await tool.confirm(shown.confirmation_token, {
      ...tool.args,
      reason: 'issue_error',
    });

    for (const answer of [again, other]) {
      expect(answer.status).toBe('result_unknown');
      expect(answer.message).toContain('nfse_get');
      expect(answer).not.toHaveProperty('confirmation_token');
    }
    expect(tool.done).toHaveBeenCalledTimes(1);
  });

  it('frees a new preview when the execution was refused before doing anything', async () => {
    const tool = setup('nfse_cancel');
    tool.done.mockRejectedValueOnce(
      new FiscalValidationError([
        { field: 'description', code: 'required', message: 'required' },
      ]),
    );
    const shown = await tool.preview();
    await expect(tool.confirm(shown.confirmation_token)).rejects.toThrow();

    const answer = await tool.confirm(shown.confirmation_token);

    expect(answer.status).toBe('preview');
    expect(answer.message).toContain('did nothing');
    await tool.confirm(answer.confirmation_token);
    expect(tool.done).toHaveBeenCalledTimes(2);
  });

  it('issues once for two simultaneous confirmations', async () => {
    const tool = setup('nfse_issue');
    const shown = await tool.preview();

    const answers = await Promise.all([
      tool.confirm(shown.confirmation_token),
      tool.confirm(shown.confirmation_token),
    ]);

    expect(tool.done).toHaveBeenCalledTimes(1);
    for (const answer of answers)
      expect(answer).not.toHaveProperty('confirmation_token');
  });

  it('never puts the certificate or its password in the preview or in Redis', async () => {
    const tool = setup('certificate_upload');
    const args = { ...tool.args, pfx_base64: 'c2VjcmV0', password: 'S3nh@!' };

    const shown = await tool.preview(args);

    const keys = await client.keys(`${prefix}:*`);
    const stored = await Promise.all(keys.map((key) => client.hgetall(key)));
    const everything = JSON.stringify([shown, keys, stored]);
    expect(everything).not.toContain('c2VjcmV0');
    expect(everything).not.toContain('S3nh@!');
  });
});
