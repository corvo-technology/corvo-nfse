import type { INestApplication } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MARKER, type WorkspaceResources } from './two-workspaces.fixture';

/** Paths that need no session, or are another protocol: no workspace role applies to them. */
export const PUBLIC_ROUTES = [
  'auth/magic-link',
  'public/',
  'webhooks/stripe',
  'webhooks/woovi',
  'integrations/inbound',
  'email-preferences/weekly-summary',
  'mcp/token',
  'mcp/revoke',
  'mcp/register',
];

export function routesWithParameters(app: INestApplication): string[] {
  return allRoutes(app).filter((route) => route.includes(':'));
}

/** `GET companies/:id` for every controller method registered in the application. */
export function allRoutes(
  app: INestApplication,
  only: (handler: object, controller: object) => boolean = () => true,
): string[] {
  const { container } = app as unknown as {
    container: {
      getModules(): Map<
        string,
        { controllers: Map<unknown, { metatype: { prototype: object } }> }
      >;
    };
  };
  const routes = new Set<string>();
  for (const module of container.getModules().values())
    for (const { metatype } of module.controllers.values()) {
      const bases = [
        Reflect.getMetadata(PATH_METADATA, metatype) as string | string[],
      ].flat();
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        const handler = Object.getOwnPropertyDescriptor(
          metatype.prototype,
          name,
        )?.value as object | undefined;
        if (typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as
          RequestMethod | undefined;
        if (method === undefined || !only(handler, metatype)) continue;
        const paths = [
          Reflect.getMetadata(PATH_METADATA, handler) as string | string[],
        ].flat();
        for (const base of bases)
          for (const path of paths) {
            const full = `${base}/${path}`.split('/').filter(Boolean).join('/');
            routes.add(`${RequestMethod[method]} ${full}`);
          }
      }
    }
  return [...routes].sort();
}

export type TenantRoute = {
  /** Values for the `:parameters`, in order, taken from the other workspace. */
  params: (b: WorkspaceResources) => Array<string | number>;
  body?: (b: WorkspaceResources) => object;
  query?: string;
  /** Multipart certificate upload. */
  upload?: boolean;
  /** The owner of the resource gets 2xx: proves the id is real. */
  ownerReads?: boolean;
};

const company = (b: WorkspaceResources) => [b.company];
const invoice = (b: WorkspaceResources) => [b.nfse];
const connection = (b: WorkspaceResources) => [b.connection];
const operation = (b: WorkspaceResources) => [b.operation];
const schedule = (b: WorkspaceResources) => [b.schedule];
const none = () => ({});
const reason = () => ({ reason: 'Teste de isolamento entre workspaces' });
const cancellation = () => ({
  reason: 'issue_error',
  description: 'Teste de isolamento entre workspaces',
});

/**
 * Every route whose parameter names something that belongs to a workspace. With the session, the
 * API key or the connection of workspace A, the id of workspace B must answer 403 or 404.
 */
export const TENANT_ROUTES: Record<string, TenantRoute> = {
  'GET companies/:id': { params: company, ownerReads: true },
  'PATCH companies/:id': {
    params: company,
    body: () => ({ legalName: 'Outra' }),
  },
  'DELETE companies/:id': { params: company },
  'GET companies/:id/fiscal-profile': { params: company, ownerReads: true },
  'PUT companies/:id/fiscal-profile': {
    params: company,
    body: () => ({ taxRegime: 'MEI', validFrom: '2026-02-01' }),
  },
  'POST companies/:id/fiscal-profile/:profileId/approve': {
    params: (b) => [b.company, b.profile],
    body: none,
  },
  'GET companies/:id/service-tax-profiles': {
    params: company,
    ownerReads: true,
  },
  'POST companies/:id/service-tax-profiles': {
    params: company,
    body: () => ({
      name: 'Perfil',
      serviceCode: '010601',
      effectiveFrom: '2026-02-01',
    }),
  },
  'PATCH companies/:id/service-tax-profiles/:serviceId': {
    params: (b) => [b.company, b.serviceProfile],
    body: () => ({ name: 'Outro' }),
  },
  'POST companies/:id/service-tax-profiles/:serviceId/approve': {
    params: (b) => [b.company, b.serviceProfile],
    body: none,
  },
  'DELETE companies/:id/service-tax-profiles/:serviceId': {
    params: (b) => [b.company, b.serviceProfile],
  },
  'GET companies/:id/nfe-settings': { params: company, ownerReads: true },
  'PUT companies/:id/nfe-settings': {
    params: company,
    body: () => ({ defaultSeries: 2 }),
  },
  'GET companies/:id/mei-limit': { params: company, ownerReads: true },
  'PUT companies/:id/mei-limit/manual-revenue': {
    params: company,
    body: () => ({ year: 2026, amount: 10 }),
  },
  'GET companies/:id/dps-sequence': { params: company, ownerReads: true },
  'PUT companies/:id/dps-sequence': {
    params: company,
    body: () => ({ lastNumber: 99 }),
  },
  'POST companies/:id/dps-sequence/check': { params: company, body: none },
  'POST companies/:id/dps-sequence/confirm': { params: company, body: none },
  'GET companies/:companyId/certificates': {
    params: company,
    ownerReads: true,
  },
  'POST companies/:companyId/certificates': { params: company, upload: true },
  'DELETE companies/:companyId/certificates/:certId': {
    params: (b) => [b.company, b.certificate],
  },
  'POST certificates/:id/replace': {
    params: (b) => [b.certificate],
    upload: true,
  },
  'DELETE certificates/:id': { params: (b) => [b.certificate] },
  'GET companies/:companyId/service-favorites': {
    params: company,
    ownerReads: true,
  },
  'POST companies/:companyId/service-favorites': {
    params: company,
    body: () => ({
      label: 'Novo',
      description: 'Novo',
      serviceCode: '010601',
    }),
  },
  'POST companies/:companyId/service-favorites/products/batch': {
    params: company,
    body: () => ({
      items: [{ description: 'Via lote', ncm: '61091000', unitPrice: 1 }],
    }),
  },
  'PATCH companies/:companyId/service-favorites/:favoriteId': {
    params: (b) => [b.company, b.favorite],
    body: () => ({ description: 'Editado' }),
  },
  'DELETE companies/:companyId/service-favorites/:favoriteId': {
    params: (b) => [b.company, b.favorite],
  },
  'GET companies/:companyId/nfe-marketplaces': {
    params: company,
    ownerReads: true,
  },
  'POST companies/:companyId/nfe-marketplaces': {
    params: company,
    body: () => ({ name: 'Novo', cnpj: '45723174000110', storeId: 'loja-1' }),
  },
  'DELETE companies/:companyId/nfe-marketplaces/:marketplaceId': {
    params: (b) => [b.company, b.marketplace],
  },
  'GET companies/:companyId/accountant-package': {
    params: company,
    ownerReads: true,
  },
  'GET companies/:companyId/accountant-package/sends': { params: company },
  'PUT companies/:companyId/accountant-package': {
    params: company,
    body: () => ({ accountantEmail: 'contador@example.com' }),
  },
  'POST companies/:companyId/accountant-package/send': {
    params: company,
    body: () => ({ month: '2026-09' }),
  },
  'GET companies/:companyId/invoice-package/summary': {
    params: company,
    query: 'month=2026-09',
  },
  'GET companies/:companyId/invoice-package': {
    params: company,
    query: 'month=2026-09',
  },

  // Documents: NFS-e here; NF-e and NFC-e go through the same routes (see DOCUMENT_ROUTES).
  'GET invoices/:id': { params: invoice, ownerReads: true },
  'GET invoices/external/:externalId': {
    params: (b) => [b.externalId],
    ownerReads: true,
  },
  'GET invoices/:id/xml': { params: invoice },
  'GET invoices/:id/pdf': { params: invoice },
  'GET invoices/:id/events': { params: invoice, ownerReads: true },
  'POST invoices/:id/download-url': {
    params: invoice,
    body: () => ({ format: 'pdf' }),
  },
  'POST invoices/:id/email': { params: invoice, body: none },
  'POST invoices/:id/cancel': { params: invoice, body: cancellation },
  'POST invoices/:id/substitute': {
    params: invoice,
    body: () => ({ description: 'Teste de isolamento entre workspaces' }),
  },
  'PUT invoices/:id': { params: (b) => [b.nfe], body: none },
  'POST invoices/:id/sync': { params: (b) => [b.nfe], body: none },
  'POST invoices/:id/discard': { params: (b) => [b.nfe], body: none },
  'POST invoices/:id/corrections': {
    params: (b) => [b.nfe],
    body: () => ({ text: 'Correção de teste entre workspaces' }),
  },

  'GET customers/:taxId': {
    params: (b) => [b.customerTaxId],
    ownerReads: true,
  },
  'PATCH customers/:taxId': {
    params: (b) => [b.customerTaxId],
    body: () => ({ name: 'Outro nome' }),
  },
  'DELETE customers/:taxId': { params: (b) => [b.customerTaxId] },

  'GET schedules/:id': { params: schedule, ownerReads: true },
  'GET schedules/:id/runs': { params: schedule, ownerReads: true },
  'PATCH schedules/:id': {
    params: schedule,
    body: () => ({ endsOn: '2031-01-10' }),
  },
  'POST schedules/:id/pause': { params: schedule, body: none },
  'POST schedules/:id/resume': { params: schedule, body: none },
  'POST schedules/:id/cancel': { params: schedule, body: none },

  'GET imports/:id': { params: (b) => [b.import], ownerReads: true },
  'GET imports/:id/rows': { params: (b) => [b.import], ownerReads: true },
  'GET imports/:id/errors.csv': { params: (b) => [b.import] },
  'POST imports/:id/emit': { params: (b) => [b.import], body: none },
  'PATCH imports/:id/rows/:line': {
    params: (b) => [b.import, 2],
    body: () => ({ item: { description: 'Outra' } }),
  },
  'DELETE imports/:id': { params: (b) => [b.import] },

  'GET integrations/connections/:id': {
    params: connection,
    ownerReads: true,
  },
  'POST integrations/connections/:id/validate': {
    params: connection,
    body: none,
  },
  'PUT integrations/connections/:id/credentials': {
    params: connection,
    body: () => ({ credentials: { apiKey: 'x' } }),
  },
  'POST integrations/connections/:id/activate': {
    params: connection,
    body: none,
  },
  'POST integrations/connections/:id/pause': {
    params: connection,
    body: none,
  },
  'POST integrations/connections/:id/disconnect': {
    params: connection,
    body: none,
  },
  'PATCH integrations/connections/:id': {
    params: connection,
    body: () => ({ noteType: 'nfse' }),
  },
  'GET integrations/connections/:id/products': { params: connection },
  'PUT integrations/connections/:id/products': {
    params: connection,
    body: () => ({ links: [] }),
  },
  'GET integrations/connections/:id/rules': {
    params: connection,
    ownerReads: true,
  },
  'PUT integrations/connections/:id/rules': {
    params: connection,
    body: () => ({ rules: [] }),
  },
  'GET integrations/connections/:id/events': { params: connection },
  'GET integrations/connections/:id/operations': { params: connection },
  'GET integrations/operations/:id': {
    params: operation,
    ownerReads: true,
  },
  'POST integrations/operations/:id/resolve': {
    params: operation,
    body: () => ({ sendEmail: false }),
  },
  'POST integrations/operations/:id/ignore': {
    params: operation,
    body: reason,
  },
  'PATCH integrations/operations/:id/customer': {
    params: operation,
    body: () => ({ name: 'Outro', taxId: '52998224725' }),
  },
  'POST integrations/operations/:id/retry': { params: operation, body: none },

  'DELETE webhooks/:id': { params: (b) => [b.webhook] },
  'POST webhooks/:id/test': { params: (b) => [b.webhook], body: none },
  'POST webhooks/deliveries/:id/retry': {
    params: (b) => [b.delivery],
    body: none,
  },

  'GET workspaces/:id': { params: (b) => [b.workspace] },
  'PATCH workspaces/:id': {
    params: (b) => [b.workspace],
    body: () => ({ monthlyLimit: 5 }),
  },
  'DELETE auth/api-keys/:id': { params: (b) => [b.apiKey] },
  'POST auth/invitations/:id/resend': {
    params: (b) => [b.invitation],
    body: none,
  },
  'DELETE auth/invitations/:id': { params: (b) => [b.invitation] },
  'PATCH auth/members/:id': {
    params: (b) => [b.member],
    body: () => ({ role: 'viewer' }),
  },
  'DELETE auth/members/:id': { params: (b) => [b.member] },
  'DELETE mcp/connections/:id': { params: (b) => [b.mcpConnection] },
  'GET billing/payments/:paymentId/status': { params: (b) => [b.payment] },
  'GET billing/checkout/:sessionId': { params: () => [`cs_test_${MARKER}`] },
};

/** The routes that also serve NF-e and NFC-e: asked again with those ids. */
export const DOCUMENT_ROUTES = [
  'GET invoices/:id',
  'GET invoices/:id/xml',
  'GET invoices/:id/pdf',
  'GET invoices/:id/events',
  'POST invoices/:id/download-url',
  'POST invoices/:id/email',
  'POST invoices/:id/cancel',
  'PUT invoices/:id',
  'POST invoices/:id/sync',
  'POST invoices/:id/discard',
  'POST invoices/:id/corrections',
];

/** Parameters that do not name a workspace resource, each with the reason. */
export const OTHER_ROUTES: Record<string, string> = {
  'GET auth/oauth/:provider/authorize': 'name of the sign-in provider',
  'GET auth/oauth/:provider/callback': 'name of the sign-in provider',
  'GET cnpj/:cnpj': 'public registry lookup',
  'GET customers/registry/:cnpj': 'public registry lookup',
  'GET plans/:slug': 'public catalogue',
  'PUT roadmap/items/:id/like': 'roadmap item, the same for every account',
  'POST referrals-admin/commissions/:id/cancel': 'platform admin only',
  'POST referrals-admin/payouts/:id/paid': 'platform admin only',
  'POST referrals-admin/payouts/:id/pix-key': 'platform admin only',
  'POST referrals-admin/payouts/:id/reject': 'platform admin only',
  'DELETE roadmap/items/:id/like': 'roadmap item, the same for every account',
  'GET d/:token': 'the link itself is the permission',
  'GET d/:token/pdf': 'the link itself is the permission',
  'GET d/:token/xml': 'the link itself is the permission',
  'GET invoice-package-links/:token': 'the link itself is the permission',
  'POST integrations/inbound/:publicId': 'signed by the sales platform',
  'POST public/security/otp/challenges/:challengeId/verify': 'sign-in code',
  'POST security/otp/challenges/:challengeId/verify': 'sign-in code',
};
