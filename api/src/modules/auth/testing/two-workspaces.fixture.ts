import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';

/** Every free-text value of workspace B carries this marker, so a leak is easy to spot. */
export const MARKER = 'bsecret';

export type WorkspaceResources = Record<
  | 'workspace'
  | 'company'
  | 'certificate'
  | 'nfse'
  | 'nfseXKey'
  | 'nfe'
  | 'nfce'
  | 'customerTaxId'
  | 'credit'
  | 'apiKey'
  | 'webhook'
  | 'delivery'
  | 'connection'
  | 'operation'
  | 'schedule'
  | 'import'
  | 'invitation'
  | 'member'
  | 'favorite'
  | 'marketplace'
  | 'profile'
  | 'serviceProfile'
  | 'auditEvent'
  | 'payment'
  | 'mcpConnection'
  | 'externalId',
  string
>;

/** One of each resource of a workspace, inserted by the schema owner. */
export async function seedWorkspaceResources(
  admin: DataSource,
  schema: string,
  tenantId: string,
  authUserId: string,
  memberUserId: string,
): Promise<WorkspaceResources> {
  const t = (name: string) => `"${schema}"."${name}"`;
  const insert = async (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    await admin.query(
      `INSERT INTO ${t(table)} (${columns.map((c) => `"${c}"`).join(',')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(',')})`,
      Object.values(row),
    );
  };
  const id = Object.fromEntries(
    [
      'company',
      'certificate',
      'nfse',
      'nfe',
      'nfce',
      'credit',
      'apiKey',
      'webhook',
      'delivery',
      'connection',
      'operation',
      'schedule',
      'import',
      'invitation',
      'favorite',
      'marketplace',
      'profile',
      'serviceProfile',
      'auditEvent',
      'payment',
      'mcpConnection',
    ].map((key) => [key, randomUUID()]),
  ) as WorkspaceResources;
  id.member = memberUserId;
  id.workspace = tenantId;
  id.customerTaxId = '52998224725';
  id.externalId = `${MARKER}-external`;
  id.nfseXKey = '3'.repeat(50);
  const service = JSON.stringify({
    code: '010601',
    description: `${MARKER} serviço`,
    municipalityCode: '3550308',
  });

  // Office mode on, so its certificate routes look the id up.
  await insert('tenant_settings', {
    tenant_id: tenantId,
    proxy_mode: true,
  });
  await insert('nfse_companies', {
    id: id.company,
    tenant_id: tenantId,
    legal_name: `${MARKER} Ltda`,
    tax_id: '11222333000181',
    municipality_code: '3550308',
    environment: 'test',
    status: 'ready',
  });
  await insert('nfse_certificates', {
    id: id.certificate,
    company_id: id.company,
    tenant_id: tenantId,
    environment: 'test',
    serial_number: '1',
    issuer: 'CN=Test CA',
    subject: `CN=${MARKER}:11222333000181`,
    fingerprint: randomUUID(),
    valid_from: new Date('2026-01-01'),
    valid_until: new Date('2030-01-01'),
    encrypted_blob: Buffer.from('x'),
    encrypted_dek: Buffer.from('x'),
    dek_iv: Buffer.from('x'),
    holder_kind: 'cnpj',
    status: 'active',
  });
  await insert('nfse_invoices', {
    id: id.nfse,
    company_id: id.company,
    tenant_id: tenantId,
    environment: 'test',
    external_id: id.externalId,
    status: 'authorized',
    customer_snapshot: JSON.stringify({
      name: `${MARKER} Cliente`,
      taxId: id.customerTaxId,
    }),
    service_snapshot: service,
    tax_snapshot: '{}',
    amount: 100,
    competence_date: '2026-09-01',
    access_key: id.nfseXKey,
    dps_series: '1',
    dps_number: 1,
    authorized_at: new Date(),
  });
  await insert('nfse_invoice_events', {
    id: randomUUID(),
    invoice_id: id.nfse,
    to_status: 'authorized',
  });
  for (const [documentId, model] of [
    [id.nfe, '55'],
    [id.nfce, '65'],
  ])
    await insert('nfe_documents', {
      id: documentId,
      tenant_id: tenantId,
      company_id: id.company,
      environment: 'test',
      model: Number(model),
      nat_op: `${MARKER} venda`,
      recipient: JSON.stringify({ name: `${MARKER} Cliente` }),
      status: 'authorized',
      id_dest: 1,
      totals: '{}',
      payment: '{}',
      idempotency_key: `${MARKER}-${model}`,
      request_hash: 'a'.repeat(64),
    });
  await insert('customers', {
    tenant_id: tenantId,
    environment: 'test',
    name: `${MARKER} Cliente`,
    tax_id: id.customerTaxId,
  });
  await insert('credit_transactions', {
    id: id.credit,
    tenant_id: tenantId,
    amount: 7,
    type: 'bonus',
    source: 'bonus',
    description: `${MARKER} créditos`,
  });
  await insert('api_keys', {
    id: id.apiKey,
    tenant_id: tenantId,
    name: `${MARKER} chave`,
    environment: 'test',
    key_prefix: `corvo_test_${randomUUID().slice(0, 12)}`,
    key_hash: 'x',
    scope: 'full_access',
  });
  await insert('webhook_configs', {
    id: id.webhook,
    tenant_id: tenantId,
    environment: 'test',
    url: `https://${MARKER}.example.com/hook`,
    events: '{nfse.invoice.authorized}',
    secret: `${MARKER}-secret`,
  });
  await insert('webhook_deliveries', {
    id: id.delivery,
    tenant_id: tenantId,
    webhook_config_id: id.webhook,
    event_type: 'nfse.invoice.authorized',
    url: `https://${MARKER}.example.com/hook`,
    status: 'failed',
  });
  await insert('integration_connections', {
    id: id.connection,
    tenant_id: tenantId,
    company_id: id.company,
    public_id: `${MARKER}${randomUUID().slice(0, 12)}`,
    provider: 'stripe',
    environment: 'test',
    credentials_enc: 'x',
    state: 'active',
  });
  await insert('integration_operations', {
    id: id.operation,
    tenant_id: tenantId,
    connection_id: id.connection,
    provider: 'stripe',
    environment: 'test',
    external_account_id: `${MARKER}-account`,
    operation_key: `${MARKER}-operation`,
    commercial_state: 'paid',
    snapshot: JSON.stringify({
      externalRefs: [],
      items: [],
      customer: { name: `${MARKER} Cliente` },
      amountCents: 100,
      currency: 'BRL',
    }),
  });
  await insert('invoice_schedules', {
    id: id.schedule,
    tenant_id: tenantId,
    environment: 'test',
    company_id: id.company,
    kind: 'recurring',
    frequency: 'MONTHLY',
    anchor_on: '2030-01-10',
    next_run_on: '2030-01-10',
    invoice_input: JSON.stringify({ description: MARKER }),
  });
  await insert('imports', {
    id: id.import,
    tenant_id: tenantId,
    environment: 'test',
    user_id: authUserId,
    file_name: `${MARKER}.csv`,
    file_hash: 'a'.repeat(64),
    status: 'ready',
  });
  await insert('import_rows', {
    tenant_id: tenantId,
    import_id: id.import,
    line: 2,
    data: JSON.stringify({ description: MARKER }),
    status: 'valid',
  });
  await insert('tenant_invitations', {
    id: id.invitation,
    tenant_id: tenantId,
    email: `${MARKER}-invite@example.com`,
    name: `${MARKER} convidada`,
    status: 'pending',
    role: 'developer',
    permissions: '{}',
    expires_at: new Date(Date.now() + 86_400_000),
    updated_at: new Date(Date.now() - 3_600_000),
  });
  await insert('service_favorites', {
    id: id.favorite,
    tenant_id: tenantId,
    company_id: id.company,
    label: `${MARKER} favorito`,
    description: `${MARKER} favorito`,
    service_code: '010601',
  });
  await insert('integration_product_links', {
    id: randomUUID(),
    tenant_id: tenantId,
    connection_id: id.connection,
    product_key: `name:${MARKER}`,
    product_id: id.favorite,
  });
  await insert('nfe_marketplaces', {
    id: id.marketplace,
    tenant_id: tenantId,
    company_id: id.company,
    name: `${MARKER} mkt`,
    cnpj: '45723174000110',
    store_id: `${MARKER}-loja`,
  });
  await insert('company_fiscal_profiles', {
    id: id.profile,
    tenant_id: tenantId,
    company_id: id.company,
    tax_regime: 'MEI',
    valid_from: '2026-01-01',
    source: 'manual',
  });
  await insert('company_service_tax_profiles', {
    id: id.serviceProfile,
    tenant_id: tenantId,
    company_id: id.company,
    name: `${MARKER} perfil`,
    service_code: '010601',
    effective_from: '2026-01-01',
    classification_source: 'manual',
  });
  await insert('account_audit_events', {
    id: id.auditEvent,
    tenant_id: tenantId,
    actor_type: 'user',
    actor_label: `${MARKER} pessoa`,
    action: 'company.created',
  });
  await insert('payment_intents', {
    id: id.payment,
    tenant_id: tenantId,
    provider: 'woovi',
    provider_ref: `${MARKER}-ref-${randomUUID()}`,
    kind: 'avulso',
    units: 10,
    amount_cents: 990,
    status: 'pending',
  });
  const session = randomUUID();
  await insert('auth_sessions', {
    id: session,
    auth_user_id: authUserId,
    expires_at: new Date(Date.now() + 86_400_000),
    client_id: 'corvo-mcp',
    kind: 'oauth_refresh',
    refresh_token_hash: randomUUID(),
  });
  await insert('mcp_connections', {
    id: id.mcpConnection,
    auth_user_id: authUserId,
    tenant_id: tenantId,
    client_id: 'corvo-mcp',
    session_id: session,
    scopes: '{nfse:read}',
  });
  return id;
}

/** Every row of one workspace, to prove that nothing in it changed. */
export async function snapshotWorkspace(
  admin: DataSource,
  schema: string,
  tenantId: string,
): Promise<Record<string, string>> {
  const tables: Array<{ table_name: string }> = await admin.query(
    `SELECT table_name FROM information_schema.columns
     WHERE table_schema = $1 AND column_name = 'tenant_id' ORDER BY table_name`,
    [schema],
  );
  const queries: Array<[string, string]> = tables.map(({ table_name }) => [
    table_name,
    `SELECT to_jsonb(x) AS row FROM "${schema}"."${table_name}" x WHERE x.tenant_id = $1`,
  ]);
  queries.push(
    [
      'tenants',
      `SELECT to_jsonb(x) AS row FROM "${schema}".tenants x WHERE x.id = $1`,
    ],
    [
      'nfse_invoice_events',
      `SELECT to_jsonb(x) AS row FROM "${schema}".nfse_invoice_events x JOIN "${schema}".nfse_invoices i ON i.id = x.invoice_id WHERE i.tenant_id = $1`,
    ],
    [
      'nfse_dps_sequences',
      `SELECT to_jsonb(x) AS row FROM "${schema}".nfse_dps_sequences x JOIN "${schema}".nfse_companies c ON c.id = x.company_id WHERE c.tenant_id = $1`,
    ],
  );
  const snapshot: Record<string, string> = {};
  for (const [table, sql] of queries) {
    const rows: Array<{ row: unknown }> = await admin.query(sql, [tenantId]);
    snapshot[table] = rows
      // Using a key updates it: only what a request could change matters here.
      .map((r) => JSON.stringify({ ...(r.row as object), last_used_at: null }))
      .sort()
      .join('\n');
  }
  return snapshot;
}
