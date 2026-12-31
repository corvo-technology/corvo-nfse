/**
 * Every table with a `tenant_id`, and what happens to it when a workspace is erased.
 * `workspace-purge.postgres.integration.spec.ts` fails when a migration adds one that is not here.
 */

/**
 * Deleted one by one, in an order the foreign keys without a cascade accept. Not only the tables
 * that lack a cascade: naming them all keeps the order explicit.
 */
export const PURGED_TENANT_TABLES = [
  'webhook_deliveries',
  'webhook_configs',
  'webhook_events',
  'invoice_download_links',
  'accountant_package_sends',
  'integration_events',
  'integration_operations',
  'integration_rules',
  'integration_customer_links',
  'integration_product_links',
  'integration_connections',
  'import_rows',
  'imports',
  'invoice_schedule_runs',
  'invoice_schedules',
  'outbox_messages',
  'manual_review_warnings',
  'lifecycle_email_sends',
  'portal_documents',
  'portal_sync_cursors',
  'portal_issued_notes',
  'mei_limit_notices',
  'mei_manual_revenue',
  'service_favorites',
  'credit_transactions',
  'billing_usage_periods',
  'checkout_failures',
  'payment_intents',
  'nfe_document_events',
  'nfe_document_history',
  'nfe_document_items',
  'nfe_inutilizations',
  'nfe_number_sequences',
  'nfe_documents',
  'nfe_marketplaces',
  // Takes its events, fiscal snapshots and reconciliations with it (cascade).
  'nfse_invoices',
  'customers',
  'company_fiscal_profiles',
  'company_service_tax_profiles',
  'company_nfe_settings',
  // Takes the DPS sequences with it (cascade).
  'nfse_companies',
  'nfse_certificates',
  'api_keys',
  'mcp_connections',
  'auth_authorization_codes',
  'tenant_invitations',
  'roadmap_likes',
  'tenant_settings',
  'tenant_memberships',
  'tenant_billing',
  'account_audit_events',
] as const;

/** Only removed by a cascade: a trigger refuses a direct delete. */
export const CASCADED_TENANT_TABLES = [
  'invoice_fiscal_snapshots',
  'invoice_fiscal_reconciliations',
] as const;

/** What outlives the workspace, with no data of its customers. */
export const RETAINED_TENANT_TABLES = [
  // Hash of the e-mail, so the welcome notes are not granted twice.
  'free_note_claims',
  // Money received.
  'retained_payments',
] as const;
