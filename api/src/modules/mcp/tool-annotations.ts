import type { ToolAnnotations } from './mcp.server';

/** Only reads. `world` is true when it asks the government, the bank or another outside service. */
const read = (title: string, world = false): ToolAnnotations => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: world,
});

/** Changes something that can be changed back (or just adds something). */
const write = (
  title: string,
  options: { idempotent?: boolean; world?: boolean } = {},
): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: options.idempotent ?? false,
  openWorldHint: options.world ?? false,
});

/** Issues, cancels, deletes, sends or pays, or changes what will be issued later. */
const destructive = (
  title: string,
  options: { idempotent?: boolean; world?: boolean } = {},
): ToolAnnotations => ({
  title,
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: options.idempotent ?? false,
  openWorldHint: options.world ?? false,
});

/**
 * MCP annotations of every tool, by name. They are hints for the client (for example to ask the
 * person before a destructive call); the real protection is the preview + confirm
 * (CONFIRMATION_POLICIES): every destructive tool has a policy or is a listed exception.
 */
export const TOOL_ANNOTATIONS: Record<string, ToolAnnotations> = {
  // read only
  billing_usage: read('Plan usage'),
  cnpj_lookup: read('Look up a CNPJ', true),
  certificate_list: read('List office certificates'),
  company_fiscal_status: read('Fiscal status of a company'),
  company_get: read('Get a company'),
  company_list: read('List companies'),
  company_numbering_check: read('Check DPS numbering', true),
  credits_balance: read('Credits balance'),
  mei_limit_get: read('Yearly MEI revenue limit'),
  customer_list: read('List customers'),
  import_get: read('Get an import'),
  import_list: read('List imports'),
  import_rows: read('List import rows'),
  invoices_overview: read('Invoices overview'),
  nfe_marketplace_list: read('List NF-e marketplaces'),
  nfe_number_gaps: read('NF-e number gaps'),
  nfe_settings_get: read('NF-e settings', true),
  nfe_validate: read('Validate an NF-e or NFC-e'),
  nfse_calculate: read('Calculate invoice taxes'),
  nfse_download_pdf: read('Download invoice PDF'),
  nfse_get: read('Get an invoice'),
  nfse_get_download_url: read('Invoice download link'),
  nfse_get_package_url: read('Month package download link'),
  nfse_list: read('List invoices'),
  nfse_query: read('Query an invoice by access key'),
  payment_status: read('Payment status', true),
  schedule_get: read('Get a schedule'),
  schedule_list: read('List schedules'),
  schedule_runs: read('Schedule runs'),
  roadmap_list: read('Corvo roadmap'),
  service_favorite_list: read('List favorite services'),
  service_profile_list: read('List service tax profiles'),
  webhook_deliveries_list: read('List webhook deliveries'),
  referral_summary: read('Referral program summary'),
  referral_list: read('List referrals, commissions and payouts'),
  team_list: read('List the team'),
  workspace_list: read('List workspaces'),

  // writes that can be changed back
  company_create: write('Create a company'),
  company_create_batch: write('Create companies in a batch', { world: true }),
  workspace_settings_update: write('Update workspace settings', {
    idempotent: true,
  }),
  company_update: write('Update a company', { idempotent: true }),
  mei_limit_set_manual_revenue: write('Set revenue billed outside Corvo', {
    idempotent: true,
  }),
  customer_update: write('Update a customer', { idempotent: true }),
  import_create: write('Start an import'),
  import_fix_row: write('Fix an import row', { idempotent: true }),
  nfe_settings_update: write('Update NF-e settings', { idempotent: true }),
  schedule_pause: write('Pause a schedule', { idempotent: true }),
  roadmap_like: write('Like a roadmap item', { idempotent: true }),
  roadmap_suggest: write('Suggest a feature'),
  service_favorite_create: write('Create a favorite service'),
  service_favorite_create_batch: write('Save products in a batch'),
  service_favorite_update: write('Update a favorite', { idempotent: true }),
  service_profile_create: write('Create a service tax profile'),
  service_profile_update: write('Update a service tax profile', {
    idempotent: true,
  }),
  webhook_delivery_retry: write('Retry a webhook delivery', { world: true }),
  referral_link_create: write('Create the referral link', { idempotent: true }),
  referral_payout_code: write('E-mail a payout code', { world: true }),
  workspace_create: write('Create a workspace'),
  workspace_rename: write('Rename the workspace', { idempotent: true }),

  // irreversible: issue, cancel, delete, send, pay; or changes future emissions
  accountant_package_send: destructive('Send the month package', {
    world: true,
  }),
  certificate_replace: destructive('Replace an office certificate'),
  certificate_upload: destructive('Upload a certificate', { idempotent: true }),
  credits_purchase: destructive('Buy credits', { world: true }),
  customer_delete: destructive('Delete a customer', { idempotent: true }),
  import_discard: destructive('Discard an import', { idempotent: true }),
  import_emit: destructive('Issue the rows of an import', {
    idempotent: true,
    world: true,
  }),
  nfe_correct: destructive('Correct an NF-e', { world: true }),
  nfe_inutilize: destructive('Inutilize NF-e numbers', {
    idempotent: true,
    world: true,
  }),
  nfe_repeat: destructive('Repeat an NF-e', { world: true }),
  nfse_cancel: destructive('Cancel an invoice', {
    idempotent: true,
    world: true,
  }),
  nfse_email_resend: destructive('Resend an invoice email', { world: true }),
  nfse_issue: destructive('Issue an invoice', { world: true }),
  nfse_issue_batch: destructive('Issue invoices in a batch', { world: true }),
  nfse_repeat: destructive('Repeat an invoice', { world: true }),
  nfse_review: destructive('Review an invoice in manual review', {
    world: true,
  }),
  nfse_substitute: destructive('Substitute an invoice', { world: true }),
  schedule_cancel: destructive('Cancel a schedule', { idempotent: true }),
  schedule_resume: destructive('Resume a schedule', { idempotent: true }),
  schedule_update: destructive('Update a schedule', { idempotent: true }),
  service_favorite_delete: destructive('Delete a favorite service', {
    idempotent: true,
  }),
  referral_payout_request: destructive('Request a referral payout', {
    world: true,
  }),
  team_invitation_cancel: destructive('Cancel an invitation', {
    idempotent: true,
  }),
  team_invite: destructive('Invite a team member', { world: true }),
  team_member_remove: destructive('Remove a team member', { idempotent: true }),
  team_member_role_update: destructive("Change a member's role", {
    idempotent: true,
  }),
};
