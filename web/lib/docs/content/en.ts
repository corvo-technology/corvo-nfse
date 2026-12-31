// lib/docs/content/en.ts
import { SDKS } from "../../sdks";
import type { DocsTree } from "../types";
import { importsPage } from "../imports-page";
import { officePage } from "../office-page";
import { companyToolsBlocks, creditsPreviewBlock, invoiceToolsBlocks } from "../reference-extras";
import { municipalitiesPage } from "../municipalities-page";
import { nfePages } from "../nfe-pages";

const enWithRetiredCredits: DocsTree = {
  chrome: {
    homeLabel: "Introduction",
    groups: { gettingStarted: "Getting Started", reference: "Reference", guides: "Guides", nfe: "NF-e (products)" },
    copy: {
      copy: "Copy",
      copied: "Copied",
      response: "Response",
      close: "Close",
      menu: "Menu",
      table: { field: "Field", type: "Type", required: "Required", description: "Description" },
    },
    localeSwitch: { en: "English", pt: "Português" },
    notFound: { title: "Page not found", body: "Check the URL." },
  },
  home: {
    title: "Introduction",
    description: "Issue Brazilian NFS-e for MEI and Simples Nacional companies with a REST API or an AI agent (MCP): tax calculation, multiple companies and webhooks.",
    blocks: [
      {
        kind: "text",
        body: "The Corvo API lets you register companies (MEI and Simples Nacional), upload A1 certificates, calculate taxes before issuing, issue service invoices (NFS-e) and track their full lifecycle via webhooks. AI agents such as Claude Code, Cursor and Codex can do the same through the MCP server (see AI agents).",
      },
      { kind: "heading", level: 2, body: "Quickstart" },
      { kind: "text", body: "From signup to your first invoice, in the test environment. The test environment is not a simulation: it issues for real on the Sefin restricted production (no fiscal value), so the company needs an active A1 certificate in test too. Production needs a `corvo_live_` key, the company and its certificate registered in `live`, and credits." },
      { kind: "list", items: ["Create a free account at https://www.corvo.tech/login?mode=signup (no credit card).", "In the dashboard, create a test key. It starts with `corvo_test_`; invoices issued with it have no fiscal value.", "Register the issuer company with `POST /v1/companies` (`legalName`, `taxId`, `taxRegime` and `municipalityCode` are required) and upload its A1 certificate (`POST /v1/companies/:companyId/certificates`): without an active certificate the API refuses before queueing, in test as well.", "Issue the invoice with `POST /v1/invoices`. The answer is `202` with status `queued`: issuance is asynchronous.", "Track it with `GET /v1/invoices/:id` or receive the `nfse.invoice.authorized` / `nfse.invoice.rejected` webhook.", "Go to production: create a `corvo_live_` key and, in the `live` environment, register the company and upload its A1 certificate again (companies and certificates are separate per environment), through the dashboard or the API."] },
      { kind: "code", label: "bash", language: "bash", code: "export BASE_URL='https://api.corvo.tech/v1'\nexport CORVO_API_KEY='corvo_test_your_key'\n\n# 3. Register the company\ncurl -X POST \"$BASE_URL/companies\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"legalName\":\"Example Company Ltda\",\"taxId\":\"11222333000181\",\"taxRegime\":\"MEI\",\"municipalityCode\":\"3550308\"}'\n\n# 4. Issue the invoice (202, status queued)\ncurl -X POST \"$BASE_URL/invoices\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H 'Content-Type: application/json' \\\n  -H 'Idempotency-Key: pedido_123_emissao' \\\n  -d '{\"companyTaxId\":\"11222333000181\",\"amount\":100,\"service\":{\"description\":\"Consulting\"}}'\n\n# 5. Track it\ncurl \"$BASE_URL/invoices/<id>\" -H \"X-API-Key: $CORVO_API_KEY" },
      {
        kind: "text",
        body: "All paths in this documentation are relative to `BASE_URL` (`https://api.corvo.tech/v1`).",
      },
      { kind: "heading", level: 2, body: "Response formats" },
      {
        kind: "text",
        body: "REST successes use `{ \"data\": ... }` and listings add `pagination`. JSON dates are ISO 8601 strings; optional fields may be absent and nullable fields may be `null`.",
      },
      {
        kind: "table",
        head: ["Operation", "JSON format"],
        rows: [
          ["Create, fetch or update a company", "`{ \"data\": Company }`"],
          ["List companies", "`{ \"data\": Company[], \"pagination\": {...} }`"],
          ["Delete a company", "`{ \"data\": null }`"],
          ["Certificate upload / listing", "`{ \"data\": Certificate } / paginated listing`"],
          ["Issue / fetch an invoice", "`{ \"data\": Invoice }`"],
          ["List invoices and events", "`{ \"data\": [ ... ], \"pagination\": {...} }`"],
          ["Download URL / email", "`{ \"data\": ... }`"],
          ["Webhooks and deliveries", "`{ \"data\": ... } or paginated listing`"],
          ["Plan & quotas", "`{ \"data\": ... }`"],
        ],
      },
      {
        kind: "text",
        body: "Resources come directly inside `data`: an invoice is `data`, a list is `data[]`. Read `data` exactly once. PDF/XML, redirects, OAuth, MCP/JSON-RPC, health checks and `204` responses keep their own formats.",
      },
      { kind: "heading", level: 2, body: "All operations" },
      {
        kind: "text",
        body: "All paths below include the default prefix. Status codes represent success according to the HTTP contract matrix; errors follow the `ERROR_*` format described under Errors.",
      },
      {
        kind: "table",
        head: ["Method", "Path", "Function", "Success"],
        rows: [
          ["POST", "`/v1/companies`", "Register a company", "201"],
          ["GET", "`/v1/companies`", "List companies", "200"],
          ["GET", "`/v1/companies/:id`", "Fetch a company", "200"],
          ["PATCH", "`/v1/companies/:id`", "Update a company", "200"],
          ["DELETE", "`/v1/companies/:id`", "Delete a company", "200"],
          ["POST", "`/v1/companies/:companyId/certificates`", "Upload a certificate", "201"],
          ["GET", "`/v1/companies/:companyId/certificates`", "List certificates", "200"],
          ["DELETE", "`/v1/companies/:companyId/certificates/:certId`", "Revoke a certificate", "204"],
          ["POST", "`/v1/invoices`", "Request issuance", "202"],
          ["POST", "`/v1/invoices/batches`", "Request issuance of up to 50 invoices", "202"],
          ["POST", "`/v1/invoices/calculate`", "Calculate taxes without issuing", "200"],
          ["GET", "`/v1/invoices`", "List invoices", "200"],
          ["GET", "`/v1/invoices/:id`", "Fetch an invoice", "200"],
          ["GET", "`/v1/invoices/:id/xml`", "Download XML", "200"],
          ["GET", "`/v1/invoices/:id/pdf`", "Download PDF", "200"],
          ["GET", "`/v1/companies/:companyId/invoice-package`", "Download the month package (ZIP)", "200"],
          ["GET", "`/v1/invoices/:id/events`", "Fetch event history", "200"],
          ["POST", "`/v1/invoices/:id/download-url`", "Generate a signed URL", "200"],
          ["POST", "`/v1/invoices/:id/email`", "Request email delivery", "202"],
          ["POST", "`/v1/invoices/:id/cancel`", "Cancel an invoice", "200/202"],
          ["GET", "`/v1/webhooks`", "List webhook configurations", "200"],
          ["POST", "`/v1/webhooks`", "Register a webhook", "201"],
          ["DELETE", "`/v1/webhooks/:id`", "Delete a webhook", "200"],
          ["POST", "`/v1/webhooks/:id/test`", "Send a test event", "200"],
          ["GET", "`/v1/webhooks/deliveries`", "List deliveries", "200"],
          ["GET", "`/v1/webhooks/deliveries/stats`", "Fetch delivery statistics", "200"],
          ["POST", "`/v1/webhooks/deliveries/:id/retry`", "Schedule a retry", "200"],
          ["POST", "`/v1/invoices/:id/substitute`", "Substitute an authorized invoice", "202"],
          ["GET", "`/v1/customers`", "List saved customers", "200"],
          ["GET", "`/v1/customers/:taxId`", "Get a saved customer", "200"],
          ["PATCH", "`/v1/customers/:taxId`", "Correct a saved customer", "200"],
          ["DELETE", "`/v1/customers/:taxId`", "Forget a saved customer", "200"],
          ["GET", "`/v1/schedules`", "List schedules and recurrences", "200"],
          ["GET", "`/v1/schedules/:id`", "Get a schedule", "200"],
          ["GET", "`/v1/schedules/:id/runs`", "Run history of a schedule", "200"],
          ["PATCH", "`/v1/schedules/:id`", "Change a schedule", "200"],
          ["POST", "`/v1/schedules/:id/pause`", "Pause a schedule", "200"],
          ["POST", "`/v1/schedules/:id/resume`", "Resume a schedule", "200"],
          ["POST", "`/v1/schedules/:id/cancel`", "Cancel a schedule", "200"],
          ["GET", "`/v1/billing/plan`", "Fetch plan and consumption", "200"],
          ["GET", "`/v1/billing/usage`", "Fetch availability and quotas", "200"],
          ["POST", "`/v1/billing/upgrade`", "Schedule a plan change", "200"],
          ["POST", "`/v1/billing/downgrade`", "Schedule a plan change", "200"],
          ["GET", "`/v1/plans`", "List plan prices (public)", "200"],
          ["GET", "`/v1/plans/:slug`", "Fetch one plan price (public)", "200"],
          ["GET", "`/v1/plans/recommend`", "Recommend the cheapest way to cover N notes a month (public)", "200"],
        ],
      },
      {
        kind: "text",
        body: "IDs in paths represent identifiers of resources returned by the API. Store them as strings; do not use a CNPJ in place of a `:id`.",
      },
      { kind: "heading", level: 2, body: "Integration sequence" },
      {
        kind: "list",
        items: [
          "`POST /v1/companies` — register the company with its CNPJ, tax regime and fiscal municipality (`municipalityCode`); set `defaultServiceCode` to simplify invoices.",
          "Upload a valid A1 certificate (.p12) matching the CNPJ, with its password (`POST /v1/companies/:companyId/certificates`), in test and in `live`: both environments sign with it. The municipal registration is optional: provide it only if the city registered the company in the national registry.",
          "`POST /v1/invoices` — use `companyTaxId` (company CNPJ) to request issuance (the company must be ready and have an active certificate, in test and in `live`).",
          "Track the lifecycle with `GET /v1/invoices/:id` and webhooks — issuance is asynchronous.",
        ],
      },
    ],
  },
  pages: {
    sdks: {
      title: "SDKs",
      description: "Official libraries for Node.js, Python, Go, PHP, Ruby, Rust, Java, Elixir and .NET.",
      blocks: [
        { kind: "text", body: "Corvo has official SDKs in nine languages. They call the same API this documentation describes, with the same operations, field names and tax rules, so every guide here applies to all of them." },
        { kind: "callout", tone: "accent", body: "OpenAPI: `https://corvo.tech/openapi.json` is the full contract of the public API (operations, request and response schemas, errors, rate-limit headers). Each operation has a stable `operationId` such as `invoices_create` or `customers_search`; the SDK methods follow those names. Download it to generate a client or to check a hand-written one." },
        { kind: "heading", level: 2, body: "Install" },
        {
          kind: "table",
          head: ["Language", "Package", "Install", "Source"],
          rows: SDKS.map((sdk) => [sdk.name, `\`${sdk.pkg}\` (${sdk.registry})`, `\`${sdk.install}\``, `\`corvo-technology/${sdk.repo}\``]),
        },
        { kind: "callout", tone: "accent", body: "Start with a test key: invoices issued with a `corvo_test_` key have no fiscal value." },
        { kind: "heading", level: 2, body: "What every SDK does" },
        {
          kind: "list",
          items: [
          "Authenticates with `X-API-Key`. It reads `CORVO_API_KEY`, and `CORVO_BASE_URL` if you use a different API URL.",
          "The key decides the environment: `corvo_test_...` for test and `corvo_live_...` for live.",
          "Errors come back as a typed result with `code`, `status`, `requestId`, `details` and `retryAfter`, not as an exception. The iterate helpers raise when a page fails.",
          "Lists are cursor-paginated, and every SDK has an iterate helper that walks all pages.",
          "Creating an invoice and sending an email accept an idempotency key, sent as `Idempotency-Key`.",
          "Webhook signature verification (`X-Corvo-Signature`) in constant time.",
          ],
        },
        { kind: "heading", level: 2, body: "Issue an invoice" },
        { kind: "text", body: "The same call in each language. Each example reads the key from `CORVO_API_KEY` and passes an idempotency key, so repeating the call never issues the invoice twice." },
        ...SDKS.map((sdk) => ({ kind: "code" as const, label: sdk.name, language: (sdk.id === "node" ? "js" : "text") as "js" | "text", code: sdk.snippet })),
        { kind: "text", body: "Changing plans and the billing portal exist only in the dashboard, so they are not in the SDKs. The source of every SDK is in github.com/corvo-technology." },
      ],
    },
    authentication: {
      title: "Authentication",
      description: "Authenticate every request with an API key.",
      blocks: [
        {
          kind: "text",
          body: "Keys have the format `corvo_test_` or `corvo_live_` followed by 40 lowercase hexadecimal characters.",
        },
        {
          kind: "callout",
          tone: "warn",
          body: "The full key is displayed only at creation.",
        },
        { kind: "heading", level: 2, body: "Headers" },
        {
          kind: "table",
          head: ["Header", "Usage"],
          rows: [
            ["`X-API-Key`", "Required for key authentication."],
            ["`Content-Type: application/json`", "JSON bodies."],
            ["`Corvo-Workspace`", "Optional: ID of the workspace the request acts in."],
            ["`Idempotency-Key`", "Optional on issuance and email requests; recommended for safe retries of those operations."],
          ],
        },
        {
          kind: "text",
          body: "Certificate upload uses `multipart/form-data`. With `curl -F`, let curl generate the `Content-Type` with the boundary. Downloads return PDF or XML with no JSON envelope.",
        },
        { kind: "heading", level: 2, body: "Environments" },
        {
          kind: "list",
          items: [
            "Companies, certificates and invoices are accessed in the key's persisted environment: `test` or `live`.",
            "Issuance verifies the company, blocks and active certificate, in `test` and in `live`. Credits are used only in `live`.",
            "`test` is not a simulation: it issues on the Sefin restricted production (no fiscal value), signed with the company's A1 certificate, and uses no credits.",
            "Webhook deliveries use the explicit `?environment=test|live` filter; without it, they may return both of the account's environments, regardless of the key's environment.",
          ],
        },
        {
          kind: "callout",
          tone: "warn",
          body: "Credits, plan and webhook settings belong to the account. A `test` key with `full_access` can manage webhooks and read credits and billing. Plan changes, checkout and the billing portal exist only in the dashboard.",
        },
        { kind: "callout", tone: "accent", body: "The server resolves the account from authentication; resources of another account return `404`." },
        { kind: "heading", level: 2, body: "Workspaces" },
        { kind: "text", body: "Each workspace has its own companies, invoices, team and API keys, and a key only sees the workspace it was created in and, if it is `full_access`, the ones that use its plan. To issue for several clients with separate data, see [Workspaces](/en/docs/workspaces)." },
        { kind: "heading", level: 2, body: "Scopes" },
        {
          kind: "table",
          head: ["Code used in this reference", "Scope"],
          rows: [
            ["F", "`full_access`"],
            ["I", "`invoices_issue`"],
            ["V", "`invoices_view`"],
            ["RW", "`invoices_read_write`"],
          ],
        },
        {
          kind: "text",
          body: "F accepts every operation listed. I allows issuing and requesting email. V allows fetching invoices, documents, events and download URLs. RW combines invoice issuance and fetching, company fetching, certificate listing, and fetching of webhooks/deliveries/statistics. RW does not allow modifying companies, certificates, webhooks, credits or plans. Even F only reaches API-key-enabled routes; scope permissions do not open other routes.",
        },
        { kind: "heading", level: 2, body: "Example" },
        {
          kind: "code",
          label: "bash",
          language: "bash",
          code: "export BASE_URL='https://api.corvo.tech/v1'\nexport CORVO_API_KEY='corvo_test_your_key'\n\ncurl \"$BASE_URL/companies\" -H \"X-API-Key: $CORVO_API_KEY\"",
        },
      ],
    },
    workspaces: {
      title: "Workspaces",
      description: "One system of yours issues for several clients, each with separate data.",
      blocks: [
        { kind: "text", body: "A workspace is a space of its own inside Corvo, with its companies, invoices, customers, team and API keys. One person may have several." },
        { kind: "heading", level: 2, body: "When to use it" },
        { kind: "list", items: ["Your system issues invoices for several clients and each needs separate companies, invoices, customers and team.", "You want to pay for one plan and know how much each client used.", "If you only issue for your own companies, one workspace is enough: register them all in it."] },
        { kind: "heading", level: 2, body: "How the data is kept apart" },
        { kind: "text", body: "Working records, such as companies, certificates, invoices, customers, API keys and webhooks, belong to a workspace. This data is separated in two layers." },
        { kind: "list", items: ["In the API: each request acts in one workspace only, set by your key (or by the `Corvo-Workspace` header) or by the dashboard session.", "In the database: PostgreSQL uses Row-Level Security (RLS) and only returns the rows of that workspace, even if an application query forgets the filter."] },
        { kind: "text", body: "RLS is a rule of the database itself that checks, row by row, who each record belongs to before letting it be read or written." },
        { kind: "heading", level: 3, body: "What you see in practice" },
        { kind: "list", items: ["Asking in one workspace for something of another answers `404`.", "The `test` and `live` environments do not mix either: a test invoice does not show up for a `live` key."] },
        { kind: "heading", level: 3, body: "What is not separated" },
        { kind: "list", items: ["The `full_access` key of the main workspace (the one that pays for the plan) also acts in the workspaces that use its plan.", "The webhooks of the main workspace receive the events of those workspaces.", "Whoever pays for the plan sees the usage of each one.", "The owner of the main workspace is an administrator of the workspaces that use its plan."] },
        { kind: "heading", level: 2, body: "Own plan or shared plan" },
        { kind: "list", items: ["With its own plan: the workspace is billed separately, with its own plan and single invoices. It starts with no paid plan and is not created through the API.", "On another workspace's plan: the owner of the main workspace creates one that uses the invoices of its plan, on a single bill. A workspace created through the API is always of this kind.", "Either way, companies, invoices, customers and team stay separate. A workspace on another one's plan shows no prices and no plan total. When the limit runs out, you can ask in the dashboard whoever pays for the plan for more invoices."] },
        { kind: "text", body: "In the dashboard, a signed-in person creates and renames workspaces. An MCP agent with the `workspace:manage` permission can too, always with a preview and a confirmation." },
        { kind: "heading", level: 2, body: "Step by step through the API" },
        { kind: "text", body: "The examples use a test key. Creating workspaces needs an active paid plan, even with a test key." },
        { kind: "heading", level: 3, body: "1. Create the key in the main workspace" },
        { kind: "text", body: "In the dashboard, in the workspace that pays for the plan, open API keys, click Create key and choose the test environment and the `full_access` scope. The full key is shown only when created." },
        { kind: "heading", level: 3, body: "2. Create the client's workspace" },
        { kind: "text", body: "Send `name` (2 to 60 characters). `externalId` is your own reference for the client (up to 100 characters) and `monthlyLimit` is the limit of invoices per billing period. Both are optional." },
        { kind: "code", label: "bash", language: "bash", code: "export BASE_URL='https://api.corvo.tech/v1'\nexport CORVO_API_KEY='corvo_test_your_key'\n\ncurl -X POST \"$BASE_URL/workspaces\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"name\":\"Example Client\",\"externalId\":\"client-001\",\"monthlyLimit\":50}'" },
        { kind: "code", label: "201 Created", language: "json", code: "{\n  \"data\": {\n    \"id\": \"b4098865-ae1b-4d63-b265-0deb10f4c0bb\",\n    \"name\": \"Example Client\",\n    \"externalId\": \"client-001\",\n    \"monthlyLimit\": 50,\n    \"used\": 0,\n    \"remaining\": 50,\n    \"createdAt\": \"2026-12-01T12:00:00.000Z\"\n  }\n}" },
        { kind: "text", body: "Keep the `id`. Sending the same `externalId` again returns the existing workspace, with `200` and unchanged. No new key is created." },
        { kind: "heading", level: 3, body: "3. Register the client's company" },
        { kind: "text", body: "Send the `id` in the `Corvo-Workspace` header. The answer is `201` and the company keeps `setupGaps: [\"certificate\"]` until the next step. All fields are in [Companies](/en/docs/companies)." },
        { kind: "code", label: "bash", language: "bash", code: "export WORKSPACE_ID='b4098865-ae1b-4d63-b265-0deb10f4c0bb'\n\ncurl -X POST \"$BASE_URL/companies\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H \"Corvo-Workspace: $WORKSPACE_ID\" \\\n  -H 'Content-Type: application/json' \\\n  -d '{\n    \"legalName\": \"Example Company Ltda\",\n    \"taxId\": \"11222333000181\",\n    \"taxRegime\": \"Simples Nacional\",\n    \"simplesRate\": \"6.54\",\n    \"municipalityCode\": \"3550308\",\n    \"defaultServiceCode\": \"010101\"\n  }'" },
        { kind: "heading", level: 3, body: "4. Upload the A1 certificate" },
        { kind: "text", body: "Use the company `id`. The CNPJ of the certificate must be the company's. See [Certificates](/en/docs/certificates)." },
        { kind: "code", label: "bash", language: "bash", code: "export COMPANY_ID='COMPANY_ID'\n\ncurl -X POST \"$BASE_URL/companies/$COMPANY_ID/certificates\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H \"Corvo-Workspace: $WORKSPACE_ID\" \\\n  -F 'file=@certificate.pfx' \\\n  -F 'password=CERTIFICATE_PASSWORD'" },
        { kind: "heading", level: 3, body: "5. Issue the first test invoice" },
        { kind: "text", body: "The answer is `202`: the invoice is queued and not yet authorized. A test invoice goes to the government's restricted production environment, has no fiscal value and uses no credits. See [Invoices](/en/docs/invoices)." },
        { kind: "code", label: "bash", language: "bash", code: "curl -X POST \"$BASE_URL/invoices\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H \"Corvo-Workspace: $WORKSPACE_ID\" \\\n  -H 'Content-Type: application/json' \\\n  -H 'Idempotency-Key: client-001-order-1' \\\n  -d '{\n    \"companyTaxId\": \"11222333000181\",\n    \"externalId\": \"order_1\",\n    \"service\": { \"description\": \"Service provided\" },\n    \"amount\": 150.50,\n    \"competenceDate\": \"2026-10-01\"\n  }'" },
        { kind: "heading", level: 3, body: "6. Get the invoice" },
        { kind: "text", body: "Use the `id` returned when issuing and the same header. Without it, the key looks in the main workspace and answers `404`. To know when the invoice is authorized, see [Asynchronous issuance](/en/docs/async-issuance)." },
        { kind: "code", label: "bash", language: "bash", code: "export INVOICE_ID='INVOICE_ID'\n\ncurl \"$BASE_URL/invoices/$INVOICE_ID\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H \"Corvo-Workspace: $WORKSPACE_ID\"" },
        { kind: "heading", level: 2, body: "Which key to use" },
        { kind: "table", head: ["Situation", "Key", "Corvo-Workspace header"], rows: [["One system of yours serves all clients", "The `full_access` key of the main workspace", "Yes, with the ID of the client's workspace"], ["The client calls the API directly", "A key created inside their workspace", "Not needed"]] },
        { kind: "heading", level: 3, body: "Create a key inside the client's workspace" },
        { kind: "list", items: ["In the dashboard, switch to the client's workspace in the workspace selector.", "Open API keys and click Create key.", "Choose the environment and the scope, and copy the key: it is shown only once."] },
        { kind: "callout", tone: "danger", body: "The `full_access` key of the main workspace gives access to every workspace that uses its plan. Do not hand that key to the client." },
        { kind: "heading", level: 2, body: "Monthly limit and usage" },
        { kind: "text", body: "`monthlyLimit` adds up every invoice type in the billing period. With no limit (absent or `null`), the quotas of the paying plan still apply. Test invoices do not count." },
        { kind: "text", body: "`GET /workspaces/usage` shows the usage of the plan and of each workspace. `PATCH /workspaces/{id}` changes `name`, `monthlyLimit` and `externalId`; `monthlyLimit: null` removes the limit." },
        { kind: "code", label: "bash", language: "bash", code: "curl \"$BASE_URL/workspaces/usage\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\"\n\ncurl -X PATCH \"$BASE_URL/workspaces/$WORKSPACE_ID\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"monthlyLimit\":100}'\n\ncurl -X PATCH \"$BASE_URL/workspaces/$WORKSPACE_ID\" \\\n  -H \"X-API-Key: $CORVO_API_KEY\" \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"monthlyLimit\":null}'" },
        { kind: "text", body: "To list the workspaces of the plan, use `GET /workspaces` (it accepts the `externalId` filter). To get one, `GET /workspaces/{id}`. These routes need the `full_access` key and do not accept the `Corvo-Workspace` header." },
        { kind: "heading", level: 2, body: "Webhooks, environment and rate limits" },
        { kind: "list", items: ["The webhooks of the main workspace also receive the events of the workspaces that use its plan, in the same environment as the endpoint. The `workspaceId` field says which one. See [Webhooks](/en/docs/webhooks).", "The environment (`test` or `live`) comes from the key, with or without the header.", "Each key has 300 requests per minute in each workspace and 1200 per minute across all of them.", "Workspace creation accepts 60 calls per minute per key. The other limits are in [Rate limits](/en/docs/rate-limits)."] },
        { kind: "heading", level: 2, body: "Errors" },
        { kind: "table", head: ["HTTP", "Code", "When it happens", "What to do"], rows: [["403", "`ERROR_WORKSPACE_PLAN_REQUIRED`", "Creating a workspace without an active paid plan.", "Activate a plan in the dashboard."], ["403", "`ERROR_WORKSPACE_KEY_NOT_ALLOWED`", "The key is not `full_access` and the call uses the workspace routes or another workspace's header.", "Use the `full_access` key of the main workspace."], ["403", "`ERROR_WORKSPACE_PLAN_SHARED`", "The key belongs to a workspace that uses another one's plan and tried to create, list or change workspaces.", "Use the key of the workspace that pays."], ["404", "`ERROR_WORKSPACE_NOT_FOUND`", "The ID does not exist or does not use this key's plan.", "Check the `id` with `GET /workspaces`."], ["400", "`ERROR_WORKSPACE_HEADER_NOT_ALLOWED`", "`Corvo-Workspace` sent on a `/workspaces` route.", "Remove the header: the ID goes in the path."], ["409", "`ERROR_WORKSPACE_EXTERNAL_ID_TAKEN`", "`PATCH` with an `externalId` another workspace already has.", "Send another value."], ["422", "`ERROR_WORKSPACE_LIMIT_REACHED`", "Issuing in `live` in a workspace that reached its `monthlyLimit`.", "Raise the limit or remove it with `null`."], ["409", "`ERROR_WORKSPACE_PENDING_DELETION`", "Writing to a workspace that is waiting to be deleted, or when the main one is.", "Undo the deletion in the dashboard."], ["409", "`ERROR_ACCOUNT_DELETION_PENDING`", "Creating a workspace while the owner's account is waiting to be deleted.", "Undo the deletion in the dashboard."], ["429", "`ERROR_RATE_LIMIT_EXCEEDED`", "Too many requests in the last minute.", "Wait for `Retry-After` and retry."]] },
        { kind: "text", body: "Plan quota, validation and the other errors are in [Errors](/en/docs/errors)." },
        { kind: "heading", level: 2, body: "Dashboard only" },
        { kind: "list", items: ["Creating and revoking API keys.", "Deleting a workspace, in Settings, under the Workspace tab.", "Changing plans and paying."] },
      ],
    },
    errors: {
      title: "Errors",
      description: "Error body, `ERROR_*` codes, status codes and retry guidance.",
      blocks: [
        {
          kind: "text",
          body: "Fields not declared in the DTOs are rejected, including inside nested objects. Every REST failure uses the same body; there is no separate `error` field anymore.",
        },
        { kind: "heading", level: 2, body: "Error format" },
        {
          kind: "code",
          label: "json",
          language: "json",
          code: `{
  "statusCode": 400,
  "code": "ERROR_VALIDATION",
  "message": "Request validation failed",
  "details": [
    {
      "field": "customer.taxId",
      "code": "ERROR_INVALID_TAX_ID",
      "message": "Invalid tax ID"
    }
  ],
  "requestId": "9f1fc995-4ee4-4a92-b285-cf8dff227a97"
}`,
        },
        {
          kind: "text",
          body: "Decide by `code` and HTTP status. `message` is always an English string (never an array) meant for diagnostics. `details` is optional: for validation it is an array of `{ field, code, message }`; for application errors it holds typed public objects. `requestId` matches the `X-Request-Id` header and can be quoted to support. `5xx` failures use sanitized messages with no internal details.",
        },
        {
          kind: "callout",
          tone: "warn",
          body: "Errors on PDF/XML downloads follow this contract too. Redirects, OAuth, MCP/JSON-RPC, health checks and `204` responses keep their own formats.",
        },
        { kind: "heading", level: 2, body: "HTTP status codes" },
        {
          kind: "table",
          head: ["HTTP", "Usage"],
          rows: [
            ["200 / 201 / 202", "Action completed / resource created / asynchronous processing accepted."],
            ["204", "Operation completed with no body."],
            ["400", "Invalid DTO, parameter, JSON, UUID, `limit` or cursor."],
            ["401 / 403", "Missing or invalid authentication / access denied (scope, endpoint not enabled for API keys, blocked company)."],
            ["404", "Resource not found, including resources of another tenant."],
            ["409 / 410", "Conflict (duplicate CNPJ, idempotency conflict, documents not ready yet) / resource retired."],
            ["413 / 415", "Payload too large / unsupported encoding."],
            ["422", "Fiscal validation in the domain or a rejected business rule (readiness, certificate, quota)."],
            ["429", "Rate limit or cooldown; honor `Retry-After`."],
            ["500 / 502 / 503 / 504", "Internal error / invalid dependency / unavailability / timeout."],
          ],
        },
        { kind: "heading", level: 2, body: "Common codes" },
        {
          kind: "table",
          head: ["code", "When it happens"],
          rows: [
            ["`ERROR_VALIDATION`", "Invalid body or query; see `details[]`."],
            ["`ERROR_INVALID_LIMIT`", "`limit` outside 1–1000 or not an integer (400)."],
            ["`ERROR_INVALID_CURSOR`", "Tampered cursor, or one from another collection, tenant or filter (400)."],
            ["`ERROR_RATE_LIMIT_EXCEEDED`", "Request limit exceeded (429)."],
            ["`ERROR_INSUFFICIENT_CREDITS` / `ERROR_QUOTA_EXCEEDED`", "Not enough credits or quota to issue."],
            ["`ERROR_COMPANY_NOT_READY` / `ERROR_COMPANY_BLOCKED`", "Company with incomplete setup (for example without `municipalityCode`), in test and in `live`, or blocked. Without an active certificate the answer is `ERROR_CERTIFICATE_NOT_FOUND` (404)."],
            ["`ERROR_IDEMPOTENCY_CONFLICT`", "Same `Idempotency-Key` with a different payload (409)."],
            ["`ERROR_TAX_REGIME_NOT_SUPPORTED`", "Only MEI and Simples Nacional companies are supported (422)."],
            ["`ERROR_VALIDATION` with `details[].code` `ERROR_DEDUCTION_NOT_ALLOWED_FOR_REGIME` or `ERROR_SIMPLES_SUBLIMIT_NOT_SUPPORTED`", "A deduction from the ISS base that a MEI or a Simples company cannot declare, or a Simples company with federal taxes outside the DAS (`regApTribSN` 3), which is not supported yet (422)."],
            ["`ERROR_GONE`", "Retired operation, such as one-off credit purchases (410)."],
          ],
        },
        { kind: "heading", level: 2, body: "Best practices" },
        {
          kind: "list",
          items: [
            "For non-2xx responses, keep the status, `code` and `requestId` in diagnostics — never log the API key.",
            "Retry with backoff on 429/503; on 429 wait for `Retry-After`. On issuance, preserve the idempotency key and the payload.",
            "Do not repeat validation errors without fixing the data listed in `details`.",
          ],
        },
      ],
    },
    "rate-limits": {
      title: "Rate limits",
      description: "Request limits per identity and per IP, in 60-second windows.",
      blocks: [
        {
          kind: "table",
          head: ["Identity", "Limit per 60-second window"],
          rows: [
            ["Validated API key, in each workspace (summed across endpoints)", "300"],
            ["Validated API key, all workspaces together", "1200"],
            ["Public routes, per IP", "120"],
            ["Whole tenant (all keys and sessions together)", "600"],
            ["Pre-authentication protection, per IP", "1200"],
          ],
        },
        {
          kind: "text",
          body: "Sensitive routes have extra per-route budgets on top of the general limit: OTP, magic link, OAuth and Turnstile (10 to 30 per minute per IP), MCP client registration, token and revocation (10 to 30 per minute per IP), and the costly authenticated routes `POST /invoices`, `POST /invoices/calculate` (120 per minute per tenant), `POST /invoices/batches` (10 per minute per tenant) and certificate upload (10 per minute per tenant). Health checks, preflight and Stripe receiving are exempt. Creating more API keys does not raise the ceiling of a workspace: the tenant-wide limit applies across all of them.",
        },
        {
          kind: "text",
          body: "Headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` (Unix timestamp in seconds). On `429`, the `Retry-After` header gives the seconds until you can retry and the body carries `code: \"ERROR_RATE_LIMIT_EXCEEDED\"`. On sensitive routes, the route-specific headers replace the general ones.",
        },
        {
          kind: "callout",
          tone: "accent",
          body: "Honor `Retry-After` before retrying and use exponential backoff during spikes. Do not treat the plan's `throughputRps` as the HTTP limit. When the server is saturated it answers `503` with `code: \"ERROR_SERVER_BUSY\"` and `Retry-After: 1`: retry with backoff.",
        },
      ],
    },
    companies: {
      title: "Companies",
      description: "Register and manage the companies used for NFS-e issuance.",
      blocks: [
        {
          kind: "text",
          body: "Permissions: fetches use `nfse.companies.view`; writes use `nfse.companies.manage`.",
        },
        { kind: "heading", level: 2, body: "From signup to issuing" },
        { kind: "list", items: [
          "`POST /v1/companies` with `taxRegime` and `municipalityCode`. `municipalReg` is optional.",
          "`POST /v1/companies/:id/certificates` with the A1 certificate.",
          "`POST /v1/invoices`.",
        ] },
        { kind: "callout", tone: "accent", body: "The regime sent when creating the company creates its fiscal profile, valid from today and already approved by the caller (user or API key). Without a customer or with a CPF customer there is no approval step or service setup: classification comes from the official catalog by `service.code`. With a CNPJ customer the federal withholding depends on the service policy: create the service profile with `withholdingPolicy` `NONE_CONFIRMED` or `CONFIGURED` and approve it, otherwise the calculation returns `blocked` with `TAX_APPLICABILITY_UNKNOWN`. `GET /v1/companies/:id` shows `status` and `setupGaps` (`municipality_code`, `certificate`). Use `POST /v1/invoices/calculate` to check before issuing." },
        { kind: "callout", tone: "warn", body: "Changing `taxRegime`, `simpleNational` or `specialRegime` with `PATCH` on the same day the company was created returns `409` (`ERROR_CONFLICT`, message `profile_validity_conflict`), because an approved profile is not rewritten. For a dated change use `PUT /v1/companies/:id/fiscal-profile` with `validFrom`. Service profiles (`/v1/companies/:id/service-tax-profiles`) are optional and become required when the regime needs IBS/CBS or configured ISS: the calculation returns `FISCAL_CLASSIFICATION_REQUIRED` with the missing fields." },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/companies",
          scopes: ["full_access"],
          success: "201 Created",
          summary: "Registers a company.",
          params: {
            rows: [
              { name: "legalName", type: "string", required: true, description: "Legal name, up to 200 characters, not empty after trim." },
              { name: "taxId", type: "string", required: true, description: "Valid CNPJ; normalized before the duplicate check." },
              { name: "taxRegime", type: "string", required: true, description: "`MEI` or `Simples Nacional`. Corvo serves only these two regimes: any other value returns `422` `ERROR_TAX_REGIME_NOT_SUPPORTED`." },
              { name: "tradeName", type: "string", required: false, description: "Up to 200 characters." },
              { name: "municipalReg", type: "string or null", required: false, description: "Optional, and nonblank when sent. It is stored but **not sent on the invoice** unless `sendMunicipalReg` is `true`. `null` clears it (and turns `sendMunicipalReg` off)." },
              { name: "sendMunicipalReg", type: "boolean", required: false, description: "Default `false`. Send the municipal registration in the DPS only if the city registered this company in the national registry and the tax authority requires it; otherwise the invoice is rejected (E0120)." },
              { name: "municipalityCode", type: "string", required: true, description: "Exactly 7 digits (IBGE), required in test and live mode. Used as the issuer municipality and default service location." },
              { name: "defaultServiceCode", type: "string", required: false, description: "Exactly 6 digits (cTribNac); default for new invoices. Without it, provide `service.code` when issuing." },
              { name: "simpleNational", type: "boolean", required: false, description: "If omitted, follows the regime (`true` for MEI and Simples Nacional)." },
              { name: "specialRegime", type: "string", required: false, description: "One of `\"0\"`–`\"6\"` (regEspTrib, RTC v1.01): 0 None, 1 Cooperative Act, 2 Estimate, 3 Municipal Microenterprise, 4 Notary or Registrar, 5 Self-employed Professional, 6 Professional Partnership." },
              { name: "simplesRate", type: "string", required: false, description: "Required for `Simples Nacional`, ignored for `MEI`. Effective total rate (%) of your DAS, the one shown in the PGDAS-D, e.g. `\"6.54\"` (0 to 100, at most 2 decimals). It goes on every invoice (`pTotTribSN`). Corvo does not compute the DAS." },
              { name: "simplesIssRate", type: "string", required: false, description: "Optional, `Simples Nacional` only. Effective ISS rate (%) of your bracket (1.80 to 5.00), needed only when a customer withholds ISS. Ignored for `MEI`." },
              { name: "address", type: "object", required: false, description: "`street` (200), `number` (20), `complement` (100), `district` (100), `city` (100), `state` (2) and `zip` (10), all optional strings. A filled-in state must be a valid UF and is normalized to uppercase. A filled-in zip must be 8 digits and is stored without punctuation." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/companies" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "legalName": "Empresa Exemplo Ltda",
    "taxId": "11222333000181",
    "taxRegime": "Simples Nacional",
    "simplesRate": "6.54",
    "simpleNational": true,
    "municipalReg": "123456",
    "municipalityCode": "3550308",
    "defaultServiceCode": "010101",
    "address": {
      "street": "Rua Exemplo",
      "number": "100",
      "city": "São Paulo",
      "state": "SP",
      "zip": "01001000"
    }
  }'`,
            node: `const res = await fetch(\`\${BASE_URL}/companies\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    legalName: "Empresa Exemplo Ltda",
    taxId: "11222333000181",
    taxRegime: "Simples Nacional",
    simplesRate: "6.54",
    simpleNational: true,
    municipalReg: "123456",
    municipalityCode: "3550308",
    defaultServiceCode: "010101",
    address: {
      street: "Rua Exemplo",
      number: "100",
      city: "São Paulo",
      state: "SP",
      zip: "01001000",
    },
  }),
});
const body = await res.json();
console.log(body.data.id); // { data: Company }`,
          },
          response: {
            label: "201 Created",
            json: `{
  "data": {
    "id": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
    "legalName": "Empresa Exemplo Ltda",
    "taxId": "11222333000181",
    "taxRegime": "Simples Nacional",
    "municipalityCode": "3550308",
    "defaultServiceCode": "010101",
    "status": "pending_setup",
    "environment": "test",
    "createdAt": "2026-10-10T12:00:00.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "A duplicate CNPJ in the same account/environment returns `409`. The CNPJ cannot be changed afterwards. In `live`, creation can fail on company limit or blocked plan (`422`)." },
            { kind: "callout", tone: "accent", body: "The input body uses `address`, but the response exposes flat fields: `addressStreet`, `addressNumber`, `addressCity`, `addressState`, `addressZip` etc. `status` is `pending_setup`, `ready` or `blocked`; `setupGaps` lists pending items (`municipality_code`, `certificate`)." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/companies",
          scopes: ["full_access", "invoices_read_write"],
          success: "200 OK",
          summary: "Lists the companies in the account/environment.",
          params: {
            rows: [
              { name: "limit", type: "integer", required: false, description: "Defaults to `50`; accepts integers from 1 to 1000 (an invalid value returns `400`)." },
              { name: "cursor", type: "string", required: false, description: "`nextCursor` from the previous page, keeping the same filters." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/companies?limit=50" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/companies?limit=50\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data, body.pagination); // { data: Company[], pagination }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
      "legalName": "Empresa Exemplo Ltda",
      "taxId": "11222333000181",
      "status": "ready",
      "environment": "test"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": true,
    "nextCursor": "eyJ2IjoxLCJjcmVhdGVkQXQiOiIyMDI2LTEwLTA5VDEyOjAwOjAwLjAwMDAwMFoiLCJpZCI6IjNmMWM4YTkwIn0"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Ordering is `createdAt DESC`, then `id DESC`. Continue with `pagination.nextCursor` until `hasMore: false`; there is no `total`." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/companies/:id",
          scopes: ["full_access", "invoices_read_write"],
          success: "200 OK",
          summary: "Fetches a single company by id.",
          examples: {
            curl: `curl "$BASE_URL/companies/$COMPANY_ID" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/companies/\${process.env.COMPANY_ID}\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data); // { data: Company }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "id": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
    "legalName": "Empresa Exemplo Ltda",
    "taxId": "11222333000181",
    "municipalReg": "123456",
    "taxRegime": "Simples Nacional",
    "status": "ready",
    "environment": "test",
    "setupGaps": []
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "A company that does not exist, was deleted, or belongs to another environment/account returns `404`. An `id` that is not a valid UUID returns `400` (`ERROR_BAD_REQUEST`)." },
          ],
        },
        {
          kind: "endpoint",
          method: "PATCH",
          path: "/v1/companies/:id",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Updates a company. Accepts the creation fields, all optional. Send `simplesRate` (and `simplesIssRate`, or `null` to remove it) to update the Simples rate, for example every month.",
          params: {
            rows: [
              { name: "legalName", type: "string", required: false, description: "Legal name, up to 200 characters, not empty after trim." },
              { name: "taxId", type: "string", required: false, description: "The CNPJ cannot be changed. Sending the current CNPJ is accepted and ignored; any other value returns `422`. To use another CNPJ, create a new company." },
              { name: "taxRegime", type: "string", required: false, description: "`MEI` or `Simples Nacional`. Corvo serves only these two regimes: any other value returns `422` `ERROR_TAX_REGIME_NOT_SUPPORTED`." },
              { name: "tradeName", type: "string", required: false, description: "Up to 200 characters." },
              { name: "municipalReg", type: "string or null", required: false, description: "Optional. Stored but not sent on the invoice unless `sendMunicipalReg` is `true`. `null` clears it." },
              { name: "municipalityCode", type: "string", required: false, description: "Exactly 7 digits when provided; omit to keep the existing value. Cannot be cleared." },
              { name: "defaultServiceCode", type: "string or null", required: false, description: "Exactly 6 digits when provided. Omit to keep; null clears the default." },
              { name: "simpleNational", type: "boolean", required: false, description: "Omit it to keep the current value." },
              { name: "specialRegime", type: "string", required: false, description: "One of `\"0\"`–`\"6\"` (regEspTrib, RTC v1.01), same codes as on creation. Empty string clears it; omit to keep the current value." },
              { name: "simplesRate", type: "string", required: false, description: "Omit it to keep the current value. Send a new value to update it (for example, each month). Ignored for `MEI`." },
              { name: "simplesIssRate", type: "string or null", required: false, description: "Same format as on creation. `null` removes it." },
              { name: "address", type: "object or null", required: false, description: "Same fields as on creation. `null` clears the address." },
            ],
          },
          examples: {
            curl: `curl -X PATCH "$BASE_URL/companies/$COMPANY_ID" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "tradeName": "Novo nome", "municipalReg": "987654" }'`,
            node: `const res = await fetch(\`\${BASE_URL}/companies/\${process.env.COMPANY_ID}\`, {
  method: "PATCH",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ tradeName: "Novo nome", municipalReg: "987654" }),
});
const body = await res.json();
console.log(body.data); // { data: Company }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "id": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
    "tradeName": "Novo nome",
    "municipalReg": "987654",
    "status": "ready"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "`municipalReg: null` clears municipal registration and `address: null` clears the address. Omit `defaultServiceCode` to keep it; `null` clears it; empty or invalid values are rejected. A supplied `municipalityCode` must have 7 digits and cannot be cleared. `environment` cannot be changed. May return `400` on validation, `404`, or `409` on a duplicate CNPJ." },
          ],
        },
        {
          kind: "endpoint",
          method: "DELETE",
          path: "/v1/companies/:id",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Deletes a company (logical deletion).",
          examples: {
            curl: `curl -X DELETE "$BASE_URL/companies/$COMPANY_ID" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/companies/\${process.env.COMPANY_ID}\`, {
  method: "DELETE",
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data); // { data: null }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": null
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Returns `404` if the company is not found." },
          ],
        },
        ...companyToolsBlocks("en"),
      ],
    },
    certificates: {
      title: "Certificates",
      description: "Upload and manage A1 (PKCS#12) certificates for issuance.",
      blocks: [
        { kind: "text", body: "You can upload the A1 certificate through the dashboard (company page) or through the API with the endpoint below." },
        {
          kind: "text",
          body: "Permissions: `nfse.certificates.view` to list and `nfse.certificates.manage` to upload/revoke.",
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/companies/:companyId/certificates",
          scopes: ["full_access"],
          success: "201 Created",
          summary: "Uploads an A1 certificate (`.p12`/`.pfx`) for a company. The certificate is parsed, its validity is checked, and its CNPJ must match the company's.",
          params: {
            rows: [
              { name: "file", type: "file", required: true, description: "PKCS#12 certificate (.p12/.pfx), max 50 × 1024 bytes." },
              { name: "password", type: "string", required: true, description: "Non-empty, up to 100 characters." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/companies/$COMPANY_ID/certificates" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -F 'file=@certificate.pfx' \\
  -F 'password=CERT_PASSWORD'`,
            node: `import { readFile } from "node:fs/promises";

// FormData and File are available in browsers and Node 18+.
const form = new FormData();
form.append("file", new File([await readFile("certificate.pfx")], "certificate.pfx"));
form.append("password", process.env.CORVO_CERT_PASSWORD);

const res = await fetch(\`\${BASE_URL}/companies/\${process.env.COMPANY_ID}/certificates\`, {
  method: "POST",
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
  body: form, // no Content-Type header — the runtime sets the multipart boundary
});
const body = await res.json(); // { data: Certificate }
console.log(body.data.id);`,
          },
          response: {
            label: "201 Created",
            json: `{
  "data": {
    "id": "9a2b7c40-1d5e-4f6a-8b3c-5d7e9f0a2b41",
    "companyId": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
    "serialNumber": "3881234567",
    "issuer": "AC A1 Teste",
    "subject": "CNPJ: 11222333000181",
    "fingerprint": "AB:CD:EF:...",
    "validFrom": "2026-01-01T00:00:00.000Z",
    "validUntil": "2027-01-01T00:00:00.000Z",
    "status": "active",
    "createdAt": "2026-10-10T12:00:00.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Failures include `400` for missing file/password, `413` for size, and `422` for an expired certificate or a CNPJ that does not match the company. Parsing failures depend on the error produced by the parser; do not assume a single code for every invalid file." },
            { kind: "callout", tone: "accent", body: "The API returns metadata only — never the password or the certificate content. Possible `status` values: `active`, `expired`, `revoked`." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/companies/:companyId/certificates",
          scopes: ["full_access", "invoices_read_write"],
          success: "200 OK",
          summary: "Lists the certificates of a company.",
          examples: {
            curl: `curl "$BASE_URL/companies/$COMPANY_ID/certificates" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/companies/\${process.env.COMPANY_ID}/certificates\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: certs, pagination } = await res.json(); // { data: Certificate[], pagination }
console.log(certs.length, pagination.hasMore);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "9a2b7c40-1d5e-4f6a-8b3c-5d7e9f0a2b41",
      "companyId": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
      "serialNumber": "3881234567",
      "status": "active",
      "validUntil": "2027-01-01T00:00:00.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": false,
    "nextCursor": null
  }
}`,
          },
        },
        {
          kind: "endpoint",
          method: "DELETE",
          path: "/v1/companies/:companyId/certificates/:certId",
          scopes: ["full_access"],
          success: "204 No Content",
          summary: "Revokes a certificate and updates the company's readiness.",
          examples: {
            curl: `curl -X DELETE "$BASE_URL/companies/$COMPANY_ID/certificates/$CERT_ID" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(
  \`\${BASE_URL}/companies/\${process.env.COMPANY_ID}/certificates/\${process.env.CERT_ID}\`,
  {
    method: "DELETE",
    headers: { "X-API-Key": process.env.CORVO_API_KEY },
  },
);
console.log(res.status); // 204`,
          },
          response: { label: "204 No Content", json: "" },
          notes: [
            { kind: "callout", tone: "accent", body: "No response body. Returns `404` if the certificate/company does not match the account, the environment or the path provided." },
          ],
        },
      ],
    },
    invoices: {
      title: "Invoices",
      description: "Issue NFS-e, fetch status, download documents and request email delivery.",
      blocks: [
        {
          kind: "text",
          body: "Permissions: `nfse.invoices.issue` to issue/request email; `nfse.invoices.view` for fetches, documents and signed URLs.",
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "202 Accepted",
          summary: "Requests NFS-e issuance. Issuance is asynchronous: HTTP success means the request was registered/queued — it does not mean fiscal authorization. These examples use the CNPJ (`companyTaxId`) of a company registered with `municipalityCode` and `defaultServiceCode`. The issuer municipality always comes from the company.",
          params: {
            rows: [
              { name: "companyId", type: "string UUID", required: false, description: "Send this field or `companyTaxId`; if both exist, `companyId` takes precedence." },
              { name: "companyTaxId", type: "string", required: false, description: "CNPJ of a company already registered in the account/environment; punctuation optional." },
              { name: "externalId", type: "string", required: false, description: "Reference from the integrating system; does not replace the idempotency key." },
              { name: "customer", type: "object", required: false, description: "Optional: omit it or send `{}` for an invoice without tomador (the customer is left out of the DPS). When sent with any data, `taxId` is required (valid CPF or CNPJ, normalized); `name` is required, except when that CPF/CNPJ was saved from an earlier invoice (then the saved name is used); otherwise the answer is `422` with `customer.name` `required`, because a CPF/CNPJ never goes out as `Consumidor`. `email` is optional (required when email sending is enabled; no email format validation in this DTO/domain). `address` is optional (`street`, `number`, `complement`, `district`, `zip`, `cityCode` (IBGE, 7 digits), `city`, `state`, `country`; if you fill in city or state, fill in both; state must be valid). With no address in the request, the address saved for that CPF/CNPJ (from an accepted NF-e or set with `PATCH /v1/customers/:taxId`) is used. When street, number, district, zip and `cityCode` are all filled in, the address goes in the DPS; when the customer withholds the ISS, they are required (`422` naming the fields; the Sefin refuses it with E0237 otherwise)." },
              { name: "service", type: "object", required: true, description: "`code` is optional: without it the company `defaultServiceCode` is used and, if the company has none, `100901` (LC 116 item 10.09, representation of any nature); exactly 6 digits when provided. `municipalityCode` inherits the company municipality; when provided, exactly 7 digits and sets the service location. `description` is optional: when empty, the name of the service code is used. Empty, null or invalid values of the other fields do not use the defaults." },
              { name: "amount", type: "number", required: true, description: "Value in reais, positive, up to 9999999999.99 with at most 2 decimals." },
              { name: "competenceDate", type: "string ISO 8601", required: true, description: "Valid competence date. Without `options.type` it cannot be in the future (`422` `ERROR_FUTURE_DATE`). With `SCHEDULE` or `RECURRING` it is the date of the first run, from tomorrow on (see Scheduled and recurring invoices)." },
              { name: "discount", type: "number", required: false, description: "Unconditional discount in BRL, from 0 up to the invoice amount, at most 2 decimal places." },
              { name: "deduction", type: "number", required: false, description: "Deduction from the ISS base declared by the issuer, in BRL: greater than 0 and less than `amount` minus `discount`, at most 2 decimal places (`0` is the same as omitting it). Sent in the DPS as `vDedRed/vDR`, it reduces the ISS tax base. The invoice is still issued for the full amount. The issuer is responsible for the declared value; Corvo does not check whether the deduction is allowed. IBS/CBS is still calculated on the amount without the deduction. See ISS base deduction." },
              { name: "purchaseOrder", type: "string", required: false, description: "Purchase order or service order number the customer asked to see on the invoice, up to 60 characters on one line. Sent in the DPS as `serv/infoCompl/xPed` and printed on the PDF. It changes no tax." },
              { name: "notes", type: "string", required: false, description: "Free text printed on the invoice as complementary information, up to 2,000 characters (line breaks allowed). Sent in the DPS as `serv/infoCompl/xInfComp`. It changes no tax. A blank value is the same as omitting it." },
              { name: "email", type: "boolean", required: false, description: "Requests a notification; defaults to `false`." },
              { name: "options.email.send", type: "boolean", required: false, description: "When set, takes precedence over `email`." },
              { name: "options.type", type: "string", required: false, description: "`IMMEDIATE` (default), `SCHEDULE` or `RECURRING`. `SCHEDULE` and `RECURRING` create a schedule instead of issuing now; see Scheduled and recurring invoices." },
              { name: "options.recurrence.frequency", type: "string", required: false, description: "`WEEKLY`, `BIWEEKLY` or `MONTHLY`. Required with `RECURRING`; not allowed with the other types." },
              { name: "options.recurrence.endsOn", type: "string YYYY-MM-DD", required: false, description: "Last day the recurrence may run (inclusive). Without it, it runs until paused or cancelled." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H 'Content-Type: application/json' \\
  -H 'Idempotency-Key: pedido_123_emissao' \\
  -d '{
    "companyTaxId": "11222333000181",
    "externalId": "pedido_123",
    "customer": {
      "name": "Cliente Exemplo",
      "taxId": "52998224725",
      "email": "cliente@example.com",
      "address": { "city": "São Paulo", "state": "SP" }
    },
    "service": {
      "description": "Prestação de serviço"
    },
    "amount": 150.50,
    "competenceDate": "2026-10-01",
    "options": { "email": { "send": true } }
  }'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
    "Idempotency-Key": "pedido_123_emissao",
  },
  body: JSON.stringify({
    companyTaxId: "11222333000181",
    externalId: "pedido_123",
    customer: {
      name: "Cliente Exemplo",
      taxId: "52998224725",
      email: "cliente@example.com",
      address: { city: "São Paulo", state: "SP" },
    },
    service: {
      description: "Prestação de serviço",
    },
    amount: 150.5,
    competenceDate: "2026-10-01",
    options: { email: { send: true } },
  }),
});
const body = await res.json();
console.log(body.data.id); // { data: Invoice }`,
          },
          response: {
            label: "202 Accepted",
            json: `{
  "data": {
    "id": "6c4d2e81-0a3b-4c5d-9e7f-1a2b3c4d5e6f",
    "companyId": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
    "environment": "test",
    "externalId": "pedido_123",
    "idempotencyKey": "pedido_123_emissao",
    "status": "queued",
    "amount": 150.5,
    "currency": "BRL",
    "competenceDate": "2026-10-01T00:00:00.000Z",
    "stage": "pending",
    "createdAt": "2026-10-10T12:00:00.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Send an `Idempotency-Key` header: with the same key, account and environment and equivalent content, the hash recovers the same invoice; different content returns `409` (`ERROR_IDEMPOTENCY_CONFLICT`). The hash is computed before fiscal normalization, with canonical JSON keys and the competence date. Do not change how fields are represented between retries: a CNPJ with and without punctuation can produce different hashes. Without a key there is no deduplication." },
            { kind: "callout", tone: "warn", body: "Issuance is asynchronous — see the Async issuance guide. Track the invoice with `GET /v1/invoices/:id` or webhooks. The customer address is reduced to `city` and `state` in the snapshot; `street`, `zip` and `country` are not preserved — do not rely on them in the response." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices/batches",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "202 Accepted",
          summary: "Requests the issuance of **1 to 50 invoices in a single call**, for one company or for several. Each item has the same fields as `POST /v1/invoices` plus an optional `idempotencyKey`. Items are checked one by one: valid items are saved together in a single transaction, invalid items come back as `rejected` with the reason and are **not** saved. Issuance stays asynchronous, as in `POST /v1/invoices`.",
          params: {
            rows: [
              { name: "invoices", type: "array", required: true, description: "List of 1 to 50 items. Each item takes the fields of `POST /v1/invoices` (`companyId` or `companyTaxId`, `service`, `amount`, `competenceDate`, optional `customer`, `discount`, `deduction`, `options`...). Items can belong to different companies of the account. Fewer than 1 or more than 50 items returns `400` `ERROR_VALIDATION` for the whole request." },
              { name: "invoices[].idempotencyKey", type: "string", required: false, description: "Idempotency key of the item (up to 255 characters). With the same key and the same content, repeating the batch returns the invoice already saved with `replayed: true` instead of issuing again. The `Idempotency-Key` header is not used by this route." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices/batches" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H 'Content-Type: application/json' \\
  -d '{
    "invoices": [
      {
        "companyTaxId": "11222333000181",
        "idempotencyKey": "planilha-out-linha-2",
        "customer": { "name": "Cliente A", "taxId": "52998224725" },
        "service": { "description": "Consultoria" },
        "amount": 150.50,
        "competenceDate": "2026-10-01"
      },
      {
        "companyTaxId": "45723174000110",
        "idempotencyKey": "planilha-out-linha-3",
        "service": { "description": "Manutenção mensal" },
        "amount": 300,
        "competenceDate": "2026-10-01"
      }
    ]
  }'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/batches\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    invoices: rows.map((row, i) => ({
      companyTaxId: row.cnpj,
      idempotencyKey: \`planilha-out-linha-\${i + 2}\`,
      service: { description: row.description },
      amount: row.amount,
      competenceDate: "2026-10-01",
    })),
  }),
});
const { data } = await res.json();
for (const item of data.results) {
  if (item.status === "rejected") console.log(item.index, item.error.code, item.error.message);
}`,
          },
          response: {
            label: "202 Accepted",
            json: `{
  "data": {
    "total": 3,
    "accepted": 2,
    "rejected": 1,
    "results": [
      {
        "index": 0,
        "status": "accepted",
        "invoice": {
          "id": "6c4d2e81-0a3b-4c5d-9e7f-1a2b3c4d5e6f",
          "companyId": "3f1c8a90-6b2e-4d5a-9c11-8e2f0a7b4d11",
          "environment": "test",
          "idempotencyKey": "planilha-out-linha-2",
          "status": "queued",
          "amount": 150.5,
          "currency": "BRL",
          "competenceDate": "2026-10-01T00:00:00.000Z",
          "stage": "pending",
          "createdAt": "2026-10-10T12:00:00.000Z"
        }
      },
      {
        "index": 1,
        "status": "accepted",
        "replayed": true,
        "invoice": {
          "id": "0b7a1f52-3c4d-4e6f-8a9b-2c3d4e5f6a7b",
          "status": "queued",
          "idempotencyKey": "planilha-out-linha-3",
          "amount": 300
        }
      },
      {
        "index": 2,
        "status": "rejected",
        "error": {
          "code": "ERROR_VALIDATION",
          "message": "Request validation failed",
          "details": [
            { "field": "amount", "code": "ERROR_OUT_OF_RANGE", "message": "amount must be greater than 0" }
          ]
        }
      }
    ]
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "**All or nothing for the valid ones, never for the batch.** Every `accepted` item is saved in one single commit, with its credit reservation and its queue message. An invalid item (validation, company not found or not ready, missing certificate, plan limit) comes back `rejected` and is discarded without affecting the others. If something unexpected fails while saving, nothing at all is saved and you can repeat the same batch safely." },
            { kind: "callout", tone: "accent", body: "**Reading the result.** `results` has one entry per item, in the order sent: use `index` to match each result to the row of your spreadsheet or to your own record. Fix only the `rejected` rows and send them again; the `accepted` ones are already saved. Always send an `idempotencyKey` per item (for example `file-row-7`): after a timeout, repeating the whole batch returns the saved ones as `replayed: true` and retries only the missing ones. A key repeated inside the same batch is rejected with `ERROR_DUPLICATE_IDEMPOTENCY_KEY_IN_BATCH`." },
            { kind: "callout", tone: "warn", body: "In `live`, each accepted item reserves one credit, like `POST /v1/invoices`. When the monthly or daily limit is reached in the middle of the batch, the items that fit are saved and the rest come back `rejected` with `ERROR_MONTHLY_LIMIT_EXCEEDED`, `ERROR_DAILY_LIMIT_EXCEEDED` or `ERROR_PLAN_BLOCKED`. The route accepts up to 10 batches per minute per tenant (`429` with `Retry-After`). For AI agents, the MCP tool `nfse_issue_batch` has the same contract." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices/calculate",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "200 OK",
          summary: "Calculates the taxes of an invoice **without issuing it**: it stores no invoice, uses no credit, reserves no DPS number, schedules nothing and does not call Sefin. Use it to check the fiscal setup and show the amount to the customer before `POST /v1/invoices`.",
          params: {
            rows: [
              { name: "(corpo)", type: "objeto", required: true, description: "Same body as `POST /v1/invoices` (company, `service`, `amount`, `competenceDate`, optional `customer`, `discount`, `deduction`). Requires the `nfse.invoices.issue` permission. It does not require a certificate or a ready company." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices/calculate" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "companyTaxId": "11222333000181",
    "service": { "code": "060101", "description": "Haircut" },
    "amount": 50,
    "competenceDate": "2026-10-13"
  }'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/calculate\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    companyTaxId: "11222333000181",
    service: { code: "060101", description: "Haircut" },
    amount: 50,
    competenceDate: "2026-10-13",
  }),
});
const { data } = await res.json();
console.log(data.status, data.netReceivableAmount); // "ready" "50.00"`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "preEmission": true,
    "status": "ready",
    "disclaimer": "Pre-emission calculation. Values are not a fiscal document and may differ from the final validation by Sefin.",
    "competenceDate": "2026-10-13",
    "taxRegime": "MEI",
    "classification": {
      "serviceCode": "060101",
      "source": "official_catalog",
      "operationNature": "SERVICE",
      "nbsCode": null,
      "cst": null,
      "classCode": null,
      "serviceProfileId": null,
      "catalogValidated": false
    },
    "applicability": {
      "customerRequired": false,
      "strategy": "mei",
      "iss": {
        "status": "NOT_APPLICABLE",
        "reason": "ISS recolhido no DAS-MEI"
      },
      "federalWithholding": {
        "status": "NOT_APPLICABLE",
        "reason": "no federal withholding on payments to Simples Nacional/MEI optants (IN RFB 1.234/2012, art. 4, XI)"
      },
      "cbs": {
        "status": "NOT_APPLICABLE",
        "reason": "MEI não destaca IBS/CBS na fase de teste de 2026"
      },
      "ibs": {
        "status": "NOT_APPLICABLE",
        "reason": "MEI não destaca IBS/CBS na fase de teste de 2026"
      }
    },
    "taxes": {},
    "withholdings": [],
    "netReceivableAmount": "50.00",
    "collectionWaived": false,
    "calculation": {
      "source": "none",
      "calculatorVersion": null,
      "rulesVersion": "2026.11-r1",
      "legalReferences": [
        "Ato Conjunto RFB/CGIBS nº 4/2026, alterado pelo nº 7/2026; orientação CGNFS-e de 07/08/2026"
      ]
    },
    "warnings": [
      {
        "code": "CLASSIFICATION_NOT_CATALOG_VALIDATED",
        "message": "Service tax classification was not validated against the official catalog",
        "step": "ServiceTaxClassifier"
      }
    ],
    "pendingFields": [],
    "blocking": null,
    "trace": [
      {
        "step": "CompanyFiscalProfile",
        "status": "applied",
        "durationMs": 2.4
      },
      {
        "step": "ServiceTaxClassifier",
        "status": "applied",
        "durationMs": 7.1
      },
      {
        "step": "TaxApplicabilityResolver",
        "status": "applied",
        "durationMs": 0.3
      },
      {
        "step": "RtcTaxCalculator",
        "status": "skipped",
        "durationMs": 0.03,
        "reason": "MEI não destaca IBS/CBS na fase de teste de 2026"
      },
      {
        "step": "FiscalValidator",
        "status": "applied",
        "durationMs": 0.1
      }
    ]
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "`status: \"ready\"` means the fiscal data is complete and the calculation was done. It is a pre-emission estimate, not an authorization from Sefin. Amounts and rates are decimal strings. The response never returns the customer's name or CPF/CNPJ." },
            { kind: "callout", tone: "warn", body: "A fiscal problem is not an HTTP error: it returns `200` with `status: \"blocked\"`, `blocking` (`code`, `message`, `step`) and `pendingFields[]` listing what is missing, for example `FISCAL_CLASSIFICATION_REQUIRED` or `TAX_RATE_NOT_FOUND`. Values already computed before the block stay in the response. Invalid input follows the normal envelope (`404` unknown company, `422` invalid field)." },
            { kind: "callout", tone: "warn", body: "`503` with `Retry-After` (seconds) when the tax calculator is unavailable: retry later, never estimate. The rate limit is the same as any authenticated endpoint (`429` with `Retry-After`). A future competence date is accepted only up to 30 days ahead." },
          ],
        },
        { kind: "heading", level: 2, body: "Scheduled and recurring invoices" },
        { kind: "text", body: "Use `options.type: \"SCHEDULE\"` to issue an invoice once on a future date, or `options.type: \"RECURRING\"` to repeat it every week, every two weeks or every month. Neither issues now: they create a **schedule**, and the response is the schedule (`202`), not an invoice. `competenceDate` is the date of the first run: from tomorrow on and up to 30 days ahead (up to 31 days for `RECURRING`, so a monthly one can start today)." },
        { kind: "table", head: ["Situation", "Result"], rows: [
          ["No `options.type` (or `IMMEDIATE`) and a future `competenceDate`", "`422` with `ERROR_FUTURE_DATE` in `details[].code`."],
          ["`SCHEDULE` or `RECURRING` with a `competenceDate` from tomorrow on, within the limit (default 30 days ahead)", "`202` with the schedule (`id`, `kind`, `status: active`, `next_run_on`). The invoice only exists when the schedule runs."],
          ["`SCHEDULE` or `RECURRING` with a `competenceDate` of today or in the past", "`422` with `first_date_too_soon` in `details[].code`. To issue now, use `IMMEDIATE`."],
          ["`SCHEDULE` or `RECURRING` beyond the limit", "`422` with `schedule_horizon_exceeded`."],
          ["`RECURRING` without `options.recurrence.frequency`", "`422` with `required`. A `recurrence` with `SCHEDULE` or `IMMEDIATE` gives `422` with `not_allowed`."],
          ["`options.recurrence.endsOn` equal to or before the first date", "`422` with `ends_before_start`."],
          ["More than 200 active schedules in the account", "`422` with `ERROR_SCHEDULE_LIMIT`."],
        ] },
        { kind: "code", label: "Create a monthly recurrence", language: "bash", code: `curl -X POST "$BASE_URL/invoices" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "companyTaxId": "11222333000181",
    "service": { "description": "Monthly fee" },
    "amount": 150,
    "competenceDate": "2026-11-10",
    "options": {
      "type": "RECURRING",
      "recurrence": { "frequency": "MONTHLY", "endsOn": "2027-10-10" }
    }
  }'` },
        { kind: "code", label: "Response: the schedule", language: "json", code: `{
  "data": {
    "id": "8f6c2b1e-0d4a-4c43-9c1a-2d7f5e3b9a10",
    "kind": "recurring",
    "frequency": "MONTHLY",
    "status": "active",
    "pause_reason": null,
    "company_id": "5b0e7c5a-5d0b-4f45-8d6c-3a2a1e9d7f20",
    "anchor_on": "2026-11-10",
    "next_run_on": "2026-11-10",
    "ends_on": "2027-10-10",
    "attempts": 0,
    "last_run_on": null,
    "invoice": { "amount": 150, "service": { "description": "Monthly fee" } },
    "created_at": "2026-11-06T15:00:00.000Z"
  }
}` },
        { kind: "callout", tone: "warn", body: "Contract change: `SCHEDULE` used to return the invoice (with `scheduledFor`); it now returns the schedule. The `id` in the response is the schedule's, and the invoice shows up in `GET /v1/invoices` when the schedule runs. The credit is no longer reserved when you create it: it is used when the schedule runs. Invoices scheduled before the change are still issued normally. Schedules are not accepted in a batch (`POST /v1/invoices/batches`)." },
        { kind: "callout", tone: "accent", body: "Runs happen at 09:00 `America/Sao_Paulo`, Monday to Friday. A Saturday or Sunday date runs on Monday. The invoice takes the competence of the day it runs and uses the schedule's data at that moment. If a run cannot issue (for example, no notes available), it tries again on the next business day and you get an e-mail; after 3 failed attempts the schedule is paused and you get another e-mail. `POST /v1/schedules/:id/resume` continues from the next date, without catching up on what passed." },
        { kind: "heading", level: 3, body: "Manage schedules" },
        { kind: "table", head: ["Method", "Route", "Description", "Status"], rows: [
          ["GET", "`/v1/schedules`", "List schedules (filters `status` and `companyId`)", "200"],
          ["GET", "`/v1/schedules/:id`", "Get a schedule", "200"],
          ["GET", "`/v1/schedules/:id/runs`", "Run history: due date, day it ran, result, issued invoice or error", "200"],
          ["PATCH", "`/v1/schedules/:id`", "Change `invoice`, `endsOn`, `frequency` or `anchorOn`; applies to the next runs", "200"],
          ["POST", "`/v1/schedules/:id/pause`", "Pause", "200"],
          ["POST", "`/v1/schedules/:id/resume`", "Resume a paused schedule", "200"],
          ["POST", "`/v1/schedules/:id/cancel`", "Cancel (final)", "200"],
        ] },
        { kind: "text", body: "A schedule has `id`, `kind` (`once` or `recurring`), `frequency`, `status` (`active`, `paused`, `completed`, `cancelled`), `pause_reason` (`customer` or `failures`), `company_id`, `anchor_on`, `next_run_on`, `ends_on`, `attempts` (failures in a row, 0 to 3), `last_run_on`, `invoice` (the body issued on each run) and `created_at`. Permissions: `nfse.invoices.view` to read and `nfse.invoices.issue` to create and change. A test key sees only test schedules, and a live key only live ones." },
        { kind: "heading", level: 3, body: "Scheduling an NF-e" },
        { kind: "text", body: "An NF-e (`type: \"nfe\"`) can be scheduled and repeated the same way: send `options.type` `SCHEDULE` or `RECURRING` (and `options.recurrence`) with the NF-e body, and `competenceDate` as the day of the first run (from tomorrow on). The whole NF-e is checked now, exactly as `POST /v1/invoices/validate` does (company ready, recipient with full address, items, payments, XSD), so a broken note never becomes a schedule. The answer is `202` with the schedule, which has `type: \"nfe\"`." },
        { kind: "table", head: ["Situation", "Result"], rows: [
          ["Each run (09:00, business days)", "Issues the NF-e as it was saved, with an Idempotency-Key made of the schedule and the day: a retry or a restart never issues the same note twice. The credit is used at the run."],
          ["Items and price", "They stay as they were saved: Corvo does not control stock. To change them, `PATCH /v1/schedules/:id` with `invoice` (each field sent replaces the stored one as a whole, so send the full `items`)."],
          ["The SEFAZ is down at the run", "Nothing fails: the NF-e is queued as usual and Corvo sends it when the SEFAZ is back."],
          ["The NF-e is refused at the run (invalid data, company not ready, `NFE_PRODUCTION_DISABLED`, no credits)", "The attempt fails, is retried on the next business day and, after 3 failed attempts in a row, the schedule pauses and the workspace gets an e-mail. Resume it after fixing the cause."],
          ["`type: \"nfce\"` with `SCHEDULE` or `RECURRING`", "`422` with `INVOICE_OPERATION_NOT_SUPPORTED`: the NFC-e is a sale at the counter and is issued on the spot."],
        ] },
        { kind: "text", body: "`GET /v1/schedules` and `GET /v1/schedules/:id` answer `type` (`nfse` or `nfe`), and `GET /v1/schedules?type=nfe` filters. Permissions follow the kind: `nfe.documents.view` and `nfe.documents.issue` for an NF-e schedule. In the MCP, `nfse_issue` with `type: \"nfe\"` takes `emission_type`, `competence_date` and `recurrence_frequency`, and the `schedule_*` tools work on both kinds (`schedule_update` takes the NF-e fields in `nfe`)." },
        { kind: "heading", level: 2, body: "Customer abroad" },
        { kind: "text", body: "For a customer outside Brazil, send `customer.foreign` instead of the CPF or CNPJ. The invoice identifies the customer by its NIF (the tax id in its own country) and carries the address abroad." },
        { kind: "table", head: ["Field", "Rule"], rows: [
          ["`customer.name`", "Required for a customer abroad."],
          ["`foreign.taxId`", "Tax id in the customer's country (NIF), up to 40 characters. Send this field **or** `noTaxIdReason`, never both."],
          ["`foreign.noTaxIdReason`", "When the customer has no tax id: `exempt` or `not_required`."],
          ["`foreign.country`", "Two-letter country code (ISO 3166-1), other than `BR`."],
          ["`foreign.postalCode`, `city`, `region`", "Postal code (up to 11), city and state, province or region (up to 60 each). Required."],
          ["`foreign.street`, `number`, `district`", "Street (up to 255), number and district or neighbourhood (up to 60 each). The invoice layout requires all three."],
          ["`foreign.complement`", "Optional, up to 156 characters."],
          ["Cannot be combined", "`customer.taxId` and `customer.address` (the Brazilian address) answer `422` with `not_allowed`."],
        ] },
        { kind: "code", label: "Invoice for a customer abroad", language: "bash", code: `curl -X POST "$BASE_URL/invoices" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: pedido_981_emissao" \\
  -d '{
    "companyTaxId": "11222333000181",
    "service": { "description": "Software development" },
    "amount": 5000,
    "competenceDate": "2026-11-10",
    "customer": {
      "name": "Acme Inc.",
      "foreign": {
        "taxId": "12-3456789",
        "country": "US",
        "postalCode": "94105",
        "city": "San Francisco",
        "region": "CA",
        "street": "1 Market St",
        "number": "100",
        "district": "SoMa"
      }
    }
  }'` },
        { kind: "heading", level: 3, body: "Foreign trade (`service.foreignTrade`)" },
        { kind: "text", body: "A customer abroad always needs the foreign trade group of the DPS (`serv/comExt`). Without it the Sefin rejects the invoice with rule **E0330**, so Corvo answers `422` (in Portuguese) before queueing, without spending a credit, listing what is missing. Send `service.foreignTrade` together with `customer.foreign`. There are no defaults: each choice belongs to the issuer, and when in doubt confirm it with your accountant. Code `0` (\"unknown\") is refused by the Sefin (E0333, E0341, E0343 and E0345), so Corvo does not accept it." },
        { kind: "table", head: ["Field", "Rule"], rows: [
          ["`serviceMode`", "Service mode (`mdPrestacao`): `1` Cross-border (Transfronteiriço); `2` Consumption in Brazil; `3` Temporary movement of individuals; `4` Consumption abroad; `5` Concurrent consumption in Brazil and abroad (NT 009 layout only)."],
          ["`relationship`", "Relationship between provider and customer (`vincPrest`): `0` No relationship; `1` Subsidiary (Controlada); `2` Parent company (Controladora); `3` Affiliate (Coligada); `4` Head office (Matriz); `5` Branch (Filial ou sucursal); `6` Other."],
          ["`currency`", "Currency (`tpMoeda`): 3-number code of the Banco Central do Brasil table. `220` USD, `978` EUR, `540` GBP."],
          ["`amountInCurrency`", "Value of the service in that currency (`vServMoeda`; `vFatura` in NT 009). A number greater than zero, up to 2 decimals."],
          ["`supportMechanismProvider`", "Provider support mechanism (`mecAFComexP`), `01` to `08`: `01` None; `02` ACC; `03` ACE; `04` BNDES-Exim post-shipment; `05` BNDES-Exim pre-shipment; `06` FGE; `07` PROEX equalization; `08` PROEX financing."],
          ["`supportMechanismTaker`", "Customer support mechanism (`mecAFComexT`), `01` to `26` (official names in Portuguese): `01` None; `02` Public administration and international representation; `03` Rentals and leasing of machines, equipment, vessels and aircraft; `04` Aircraft leasing for a public air transport company; `05` Commission to foreign agents on exports; `06` Storage, handling and cargo transport expenses abroad; `07` FIFA events (subsidiary); `08` FIFA events; `09` Freight, vessel or aircraft charters and others; `10` Aeronautical material; `11` Promotion of goods abroad; `12` Promotion of Brazilian tourist destinations; `13` Promotion of Brazil abroad; `14` Promotion of services abroad; `15` RECINE; `16` RECOPA; `17` Registration and maintenance of trademarks, patents and cultivars; `18` REICOMP; `19` REIDI; `20` REPENEC; `21` REPES; `22` RETAERO; `23` RETID; `24` Royalties, technical, scientific and similar assistance; `25` Conformity assessment services under WTO agreements; `26` ZPE."],
          ["`temporaryGoodsMovement`", "Temporary movement of goods (`movTempBens`): `1` No; `2` Linked to a Single Import Declaration; `3` Linked to a Single Export Declaration."],
          ["`importDeclarationNumber`", "Optional, up to 15 characters (`nDI` in the v1.01 layout; `nDUIMP` in NT 009). Required when `temporaryGoodsMovement` is `2`; not allowed when it is `1`."],
          ["`exportRegistrationNumber`", "Optional, up to 14 characters (`nRE` in the v1.01 layout; `nDUE` in NT 009). Required when `temporaryGoodsMovement` is `3`; not allowed when it is `1`."],
          ["`invoiceNumber`, `exchangeContractNumber`", "Optional, 1 to 20 numbers (`nFatura` and `nContCambio`). They exist only in the NT 009 layout."],
          ["`sendToMdic`", "Optional: `\"0\"` do not send to the MDIC (default) or `\"1\"` send."],
          ["`resultCountry`", "Optional: country where the result of the service happened (ISO 3166-1, for example `US`). Only for the export scenarios where the Sefin requires it (rule E0590); outside them the Sefin rejects with E0591. When in doubt, leave it out."],
        ] },
        { kind: "code", label: "Invoice for a customer abroad, with foreign trade", language: "bash", code: `curl -X POST "$BASE_URL/invoices" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H 'Idempotency-Key: pedido_123_emissao' \\
  -d '{
    "companyTaxId": "11222333000181",
    "service": {
      "description": "Software development",
      "foreignTrade": {
        "serviceMode": "1",
        "relationship": "0",
        "currency": "220",
        "amountInCurrency": 1000.00,
        "supportMechanismProvider": "01",
        "supportMechanismTaker": "01",
        "temporaryGoodsMovement": "1"
      }
    },
    "amount": 5000,
    "competenceDate": "2026-11-10",
    "customer": {
      "name": "Acme Inc.",
      "foreign": {
        "taxId": "12-3456789",
        "country": "US",
        "postalCode": "94105",
        "city": "San Francisco",
        "region": "CA",
        "street": "1 Market St",
        "number": "100",
        "district": "SoMa"
      }
    }
  }'` },
        { kind: "text", body: "Without the block the answer is `422` with the field `service.foreignTrade` and a message in Portuguese: \"Tomador no exterior exige as informações de comércio exterior (regra E0330 da Sefin). Informe service.foreignTrade com: service.foreignTrade.serviceMode, service.foreignTrade.relationship, ...\". A code outside the list, a currency without 3 numbers, or an import/export document that disagrees with `temporaryGoodsMovement` also come back as `422`, field by field." },
        { kind: "text", body: "Two layouts: NT 009 uses `nFatura` (`invoiceNumber`), `nContCambio` (`exchangeContractNumber`), `nDUIMP` and `nDUE` in place of the v1.01 `nDI` and `nRE`. The same `importDeclarationNumber` and `exportRegistrationNumber` fields serve both." },
        { kind: "callout", tone: "warn", body: "Corvo **does not set the service export on its own** (`tribISSQN` 3): informing the customer abroad and the foreign trade data does not change the invoice's tax treatment. Confirm the classification with your accountant. The block also applies to `POST /v1/invoices/calculate`, batches, schedules and the MCP tools `nfse_issue`, `nfse_issue_batch` and `nfse_calculate` (field `foreign_trade`, in snake_case)." },
        { kind: "callout", tone: "accent", body: "It applies to single invoices, batches, schedules and the MCP tool `nfse_issue` (field `customer.foreign`, in snake_case). In spreadsheets, use the optional customer-abroad columns (see Importing a spreadsheet). An accepted invoice saves the customer abroad in the saved customers (see Saved customers)." },
        { kind: "heading", level: 2, body: "Substituting an invoice" },
        { kind: "text", body: "`POST /v1/invoices/:id/substitute` issues a new invoice that replaces an **authorized** one. The Receita cancels the original in the same act that authorizes the substitute, so there is no gap without a valid invoice. The answer is `202` with the substitute in `queued`, with `substitutesInvoiceId` pointing at the original." },
        { kind: "table", head: ["Field", "Rule"], rows: [
          ["`description`", "Required, 15 to 255 characters: why the invoice is being substituted. Sent in the DPS as `subst/xMotivo`."],
          ["`service.description`", "Optional. New service description."],
          ["`purchaseOrder`, `notes`", "Optional. Omitting keeps what the original had; an empty text removes it."],
          ["What does not change", "Customer, competence date and amount stay as in the original. For MEI and Simples Nacional the Receita refuses a substitute that changes any of them (rule E0061). To correct those, cancel the invoice and issue another."],
          ["Original", "Stays `authorized` until the Receita authorizes the substitute. Once it does, the original becomes `cancelled` and you receive `nfse.invoice.cancelled` with `substitutedBy`. If the Receita refuses, the original does not change and the substitute is `rejected`."],
          ["Credit", "The substitute uses a credit, like any issued invoice. The credit of the original is not returned."],
          ["Errors", "`409` `ERROR_INVOICE_NOT_SUBSTITUTABLE` when the invoice is not `authorized`; `404` when it does not exist."],
        ] },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices/:id/substitute",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "202 Accepted",
          summary: "Issues a new invoice that replaces an `authorized` one. The original stays `authorized` until the Receita authorizes the substitute and only then becomes `cancelled`; if the Receita refuses, the original does not change. Customer, competence date and amount are copied from the original.",
          params: {
            rows: [
              { name: "description", type: "string", required: true, description: "Required, 15 to 255 characters: why the invoice is being substituted (DPS `subst/xMotivo`)." },
              { name: "service.description", type: "string", required: false, description: "New service description." },
              { name: "purchaseOrder", type: "string", required: false, description: "New purchase order. Omitting keeps the original; an empty text removes it." },
              { name: "notes", type: "string", required: false, description: "New notes. Omitting keeps the original; an empty text removes it." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices/$INVOICE_ID/substitute" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: pedido_981_substituicao" \\
  -d '{
    "description": "Descricao do servico corrigida",
    "service": { "description": "Consultoria em tecnologia, outubro/2026" },
    "purchaseOrder": "PO-4521"
  }'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/substitute\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
    "Idempotency-Key": "pedido_981_substituicao",
  },
  body: JSON.stringify({
    description: "Descricao do servico corrigida",
    service: { description: "Consultoria em tecnologia, outubro/2026" },
    purchaseOrder: "PO-4521",
  }),
});
const { data } = await res.json();
console.log(res.status, data.status, data.substitutesInvoiceId); // 202 "queued" "<id da original>"`,
          },
          response: {
            label: "202 Accepted",
            json: `{
  "data": {
    "id": "9b2f4c1e-7a35-4d0f-8c21-5e6a1b3d7f90",
    "status": "queued",
    "substitutesInvoiceId": "6f1c0e2a-4b7d-4c1e-9a55-2b8f7c3d9e10",
    "substitutionDescription": "Descricao do servico corrigida",
    "amount": 1000,
    "serviceSnapshot": {
      "description": "Consultoria em tecnologia, outubro/2026",
      "code": "010601",
      "municipalityCode": "3550308",
      "purchaseOrder": "PO-4521"
    }
  }
}`,
          },
        },
        { kind: "callout", tone: "warn", body: "The deadline to substitute and some rules (for example, an invoice without an identified customer) are set by each municipality. Corvo does not know that deadline in advance: if the Receita refuses, the error code comes on the substitute invoice. Send `Idempotency-Key` to repeat the call without issuing two substitutes. On MCP, the tool is `nfse_substitute`." },
        { kind: "heading", level: 2, body: "Saved customers" },
        { kind: "text", body: "After an invoice with a customer is accepted, Corvo keeps the CPF or CNPJ, the name and the email of that customer (an accepted NF-e also keeps the address, the `indIeDest` and the state registration, to fill the next NF-e). On the next invoice for the same document, send only `customer.taxId`: the `name` (and, for an NFS-e, the saved address, when the request has none) comes from the saved customer. What you send in the request always wins, and an invoice already issued never changes." },
        { kind: "table", head: ["Rule", "Detail"], rows: [
          ["Scope", "One saved customer per document in each workspace and environment. `test` and `live` never mix."],
          ["What is filled", "The `name`, when the request carries none, and the address, when the request carries no address at all. The saved email is not used to send the invoice."],
          ["Not saved yet", "A CPF/CNPJ without `customer.name` and without a saved customer is refused with `422` (`customer.name` `required`): it never goes out as `Consumidor`. Send the name on the first invoice."],
          ["Updates", "The saved name follows the latest invoice; a saved email is kept when the invoice carries no email."],
          ["Where it applies", "Single invoices, batches, spreadsheets, schedules and recurrences, and the MCP tools."],
          ["Customer abroad", "An accepted invoice with `customer.foreign` also saves the customer, with the NIF (or the reason it has none), the country and the address abroad. It has `taxId: null` and a `foreign` object, and is found by its `id` (`GET/PATCH/DELETE /v1/customers/:id`). The same customer is recognized by country + NIF; without a NIF, by country + name (case and outer spaces ignored). The saved customer does not fill `customer.foreign` on its own: send it in the invoice, or copy it from the saved data."],
          ["Idempotency", "The request hash is computed before the name is filled, so repeating the same call still returns the same invoice."],
        ] },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/customers",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Lists the saved customers of the key's environment, most recently used first. `search` matches part of the name or the start of the CPF/CNPJ (punctuation is ignored).",
          params: {
            rows: [
              { name: "search", type: "string", required: false, description: "Part of the name or start of the document." },
              { name: "limit", type: "number", required: false, description: "Items per page (default 50)." },
              { name: "cursor", type: "string", required: false, description: "Cursor returned by the previous page." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/customers?search=acme&limit=50" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/customers?search=acme&limit=50\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data } = await res.json();
console.log(data.map((customer) => customer.name));`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "0192aaaa-0000-7000-8000-000000000001",
      "taxId": "11222333000181",
      "name": "Acme Ltda",
      "email": "financeiro@acme.com.br",
      "lastUsedAt": "2026-11-10T12:00:00.000Z",
      "createdAt": "2026-11-01T12:00:00.000Z",
      "updatedAt": "2026-11-10T12:00:00.000Z"
    },
    {
      "id": "0192aaaa-0000-7000-8000-000000000002",
      "taxId": null,
      "foreign": { "taxId": "123456789", "country": "US", "postalCode": "10001", "city": "New York", "region": "NY", "street": "Main St", "number": "1", "district": "Midtown" },
      "name": "Globex Inc",
      "email": null,
      "lastUsedAt": "2026-11-09T12:00:00.000Z",
      "createdAt": "2026-11-09T12:00:00.000Z",
      "updatedAt": "2026-11-09T12:00:00.000Z"
    }
  ],
  "pagination": { "limit": 50, "hasMore": false, "nextCursor": null }
}`,
          },
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/customers/:taxId",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Gets a saved customer by CPF or CNPJ, with or without punctuation. Answers `404` when the document was never saved.",
          examples: {
            curl: `curl "$BASE_URL/customers/11222333000181" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/customers/11222333000181\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data } = await res.json();
console.log(res.status, data?.name); // 200 "Acme Ltda"`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "taxId": "11222333000181",
    "name": "Acme Ltda",
    "email": "financeiro@acme.com.br",
    "lastUsedAt": "2026-11-10T12:00:00.000Z",
    "createdAt": "2026-11-01T12:00:00.000Z",
    "updatedAt": "2026-11-10T12:00:00.000Z"
  }
}`,
          },
        },
        {
          kind: "endpoint",
          method: "PATCH",
          path: "/v1/customers/:taxId",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "200 OK",
          summary: "Corrects the `name`, the `email`, the NF-e address, `indIeDest` or the state registration of a saved customer. Send only what changes; `null` removes a field. The correction applies to the next invoices.",
          params: {
            rows: [
              { name: "name", type: "string", required: false, description: "New name, up to 300 characters." },
              { name: "email", type: "string | null", required: false, description: "New email, or `null` to remove it." },
              { name: "address", type: "object | null", required: false, description: "Recipient address for NF-e: `street`, `number`, `complement?`, `district`, `zip` (8 digits), `cityCode` (IBGE, 7 digits), `city`, `state`. `null` removes it." },
              { name: "indIeDest", type: "1 | 2 | 9 | null", required: false, description: "1 taxpayer, 2 exempt, 9 non-taxpayer." },
              { name: "stateRegistration", type: "string | null", required: false, description: "State registration (IE) of the customer." },
            ],
          },
          examples: {
            curl: `curl -X PATCH "$BASE_URL/customers/11222333000181" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H 'Content-Type: application/json' \\
  -d '{"name":"Acme S.A."}'`,
            node: `const res = await fetch(\`\${BASE_URL}/customers/11222333000181\`, {
  method: "PATCH",
  headers: { "X-API-Key": process.env.CORVO_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ name: "Acme S.A." }),
});
const { data } = await res.json();
console.log(data.name); // "Acme S.A."`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "taxId": "11222333000181",
    "name": "Acme S.A.",
    "email": "financeiro@acme.com.br",
    "lastUsedAt": "2026-11-10T12:00:00.000Z",
    "createdAt": "2026-11-01T12:00:00.000Z",
    "updatedAt": "2026-11-10T12:00:00.000Z"
  }
}`,
          },
        },
        {
          kind: "endpoint",
          method: "DELETE",
          path: "/v1/customers/:taxId",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "200 OK",
          summary: "Forgets the saved customer. Invoices already issued do not change, and the name is no longer filled in.",
          examples: {
            curl: `curl -X DELETE "$BASE_URL/customers/11222333000181" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/customers/11222333000181\`, {
  method: "DELETE",
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
console.log(res.status); // 200`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": null
}`,
          },
        },
        { kind: "callout", tone: "accent", body: "Permissions: `nfse.invoices.view` to list and get; `nfse.invoices.issue` to correct and delete. An unknown customer answers `404`. On MCP: `customer_list`, `customer_update` and `customer_delete`." },
        { kind: "heading", level: 2, body: "ISS base deduction" },
        { kind: "text", body: "The issuer can declare in `deduction` an amount that the municipality's legislation allows to be deducted from the ISS tax base. The value is sent in the DPS as `vDedRed/vDR` and reduces the ISS base; the invoice is still issued for the full amount (`amount`)." },
        { kind: "table", head: ["Field / tax", "How it is handled"], rows: [
          ["`amount`", "Total amount of the invoice."],
          ["`deduction`", "Amount to deduct from the ISS base. Greater than 0 and less than `amount` minus `discount`; `0` is the same as omitting it."],
          ["ISS", "Base = `amount` − `discount` − `deduction`."],
          ["Federal withholdings", "Base unchanged: `amount` − `discount`."],
          ["IBS/CBS", "Calculated on the amount without the deduction."],
          ["Net receivable", "Does not change with the deduction."],
          ["Validation errors", "`422` with `out_of_range` (negative, or not less than `amount` minus `discount`) or `invalid_decimal_places` in `details[].code`, on `field: \"deduction\"`."],
          ["Response", "The invoice echoes `deduction` when one was declared."],
        ] },
        { kind: "code", label: "Invoice with a deduction", language: "bash", code: `curl -X POST "$BASE_URL/invoices" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order_123" \\
  -d '{
    "companyTaxId": "11222333000181",
    "service": { "description": "Maintenance service" },
    "amount": 100,
    "deduction": 40,
    "competenceDate": "2026-10-20"
  }'` },
        { kind: "callout", tone: "warn", body: "The issuer declares the value and is responsible for it: Corvo issues what was reported, does not check whether the deduction is allowed for the service or the municipality, and does not replace your accountant. Acceptance of the deduction by the municipality and the national system has not been validated in Produção Restrita yet; if the invoice is rejected, the reason is in `lastErrorCode` and `lastErrorMessage`." },
        { kind: "heading", level: 2, body: "Invoice schema" },
        { kind: "text", body: "Each invoice has these fields:" },
        {
          kind: "table",
          head: ["Fields", "Type / notes"],
          rows: [
            ["`id`, `companyId`", "Identification strings."],
            ["`environment`", "`test` or `live`."],
            ["`externalId`, `idempotencyKey`", "String or null."],
            ["`status`", "Enum described below."],
            ["`customerSnapshot`", "`taxId`, `name`, `email?`, `address?: { city, state, country? }`."],
            ["`serviceSnapshot`", "`description`, `code`, `municipalityCode`."],
            ["`taxSnapshot`", "Fiscal information object."],
            ["`amount`, `currency`, `competenceDate`", "Number in reais, currency and ISO 8601 date-time (the competence date at midnight UTC, e.g. `2026-10-01T00:00:00.000Z`)."],
            ["`discount`, `deduction`", "Optional numbers in reais: the unconditional discount and the issuer-declared deduction from the ISS base (see ISS base deduction)."],
            ["`dpsId`, `dpsSeries`, `dpsNumber`", "String/string/number or null."],
            ["`accessKey`, `nfseNumber`", "String/number or null."],
            ["`fiscalProvider`, `fiscalSchemaVersion`", "Strings."],
            ["`issuedAt`, `authorizedAt`", "ISO date or null."],
            ["`emailSnapshot`", "Optional object with `send`."],
            ["`lastErrorCode`, `lastErrorMessage`, `lastErrorProvider`", "String or null."],
            ["`documentsReadyAt`", "ISO date or null."],
            ["`lastEmailStatus`, `lastEmailSentAt`", "`queued`, `sent`, `failed` or null; ISO date or null."],
            ["`documentsStatus`", "Derived state: `pending` or `ready`."],
            ["`emailStatus`", "Derived state: `queued`, `sent`, `failed` or null."],
            ["`stage`", "Derived state: `pending`, `authorized`, `documents_ready`, `completed`, `failed`."],
            ["`scheduledFor`", "ISO release date of a scheduled invoice, or null."],
            ["`cancellationReason`, `cancellationDescription`", "Reason (`issue_error`, `service_not_provided` or `other`) and justification of the cancellation request, or null."],
            ["`cancelledAt`", "ISO date when the invoice reached `cancelled`, or null."],
            ["`cancellationRequestedAt`", "ISO date of a cancellation requested while the invoice was `processing`, or null. The invoice is cancelled at the Sefin as soon as it is authorized."],
            ["`createdAt`, `updatedAt`", "ISO dates."],
            ["`documentKeyVersion`", "Optional number, when present in the snapshot."],
          ],
        },
        {
          kind: "text",
          body: "`requestHash` is removed from serialization. The current response uses `documentsReadyAt`/`documentsStatus`, not the `documentsReady` boolean shown by a Swagger DTO. There is no `lastEmail` object in the current JSON — use the fields above. `stage: completed` can also occur with the email in `failed`; check `emailStatus` to know whether a send succeeded.",
        },
        {
          kind: "text",
          body: "Fiscal statuses: `queued`, `processing`, `authorized`, `rejected`, `retry_pending`, `reconciliation_required`, `manual_review`, `failed`, `cancelling`, `cancelled`. Do not treat authorization as immediate availability of every document.",
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/invoices",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Lists invoices, newest first.",
          params: {
            rows: [
              { name: "companyId", type: "string UUID", required: false, description: "Filters by company." },
              { name: "status", type: "string", required: false, description: "One of the fiscal statuses above." },
              { name: "from", type: "string ISO 8601", required: false, description: "Inclusive filter by competence date — not by `createdAt`." },
              { name: "to", type: "string ISO 8601", required: false, description: "Inclusive filter by competence date — not by `createdAt`." },
              { name: "externalId", type: "string", required: false, description: "Exact match on your own reference, for every `type` (NFS-e, NF-e and NFC-e). It is not unique: more than one invoice can have it." },
              { name: "customerTaxId", type: "string", required: false, description: "Only invoices issued to this customer, by CPF (11 digits) or CNPJ (14 characters, letters allowed in the first 12), without punctuation." },
              { name: "limit", type: "integer", required: false, description: "Integer between 1 and 1000; defaults to `50`." },
              { name: "cursor", type: "string", required: false, description: "`nextCursor` from the previous page, keeping the same filters." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/invoices?status=authorized&limit=50" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices?status=authorized&limit=50\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: invoices, pagination } = await res.json(); // { data: Invoice[], pagination }
console.log(invoices.length, pagination.nextCursor);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "6c4d2e81-0a3b-4c5d-9e7f-1a2b3c4d5e6f",
      "status": "authorized",
      "amount": 150.5,
      "competenceDate": "2026-10-01T00:00:00.000Z",
      "createdAt": "2026-10-10T12:00:00.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": true,
    "nextCursor": "eyJ2IjoxLCJjcmVhdGVkQXQiOiIyMDI2LTEwLTA5VDEyOjAwOjAwLjAwMDAwMFoiLCJpZCI6IjNmMWM4YTkwIn0"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Ordering is `createdAt DESC` with an ID tie-break. Continue with `pagination.nextCursor` until `hasMore: false`; newer inserts do not show up when continuing, and there is no `total`." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/invoices/external/:externalId",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Finds an invoice by your own reference (the `externalId` sent when issuing). Same answer as `GET /v1/invoices/:id`, searching NFS-e, NF-e and NFC-e; `type` in the body says which one it is.",
          examples: {
            curl: `curl "$BASE_URL/invoices/external/pedido_123" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/external/\${encodeURIComponent("pedido_123")}\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.id, body.data.type); // { data: Invoice }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "id": "6c4d2e81-0a3b-4c5d-9e7f-1a2b3c4d5e6f",
    "type": "nfse",
    "externalId": "pedido_123",
    "status": "authorized"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "No invoice with that `externalId` answers `404 ERROR_INVOICE_NOT_FOUND`. The `externalId` is not unique: when more than one invoice has it, the answer is `409 ERROR_EXTERNAL_ID_AMBIGUOUS` with `details`, an array with one entry per match (`id`, `type`, `status`, `createdAt`); read the one you want with `GET /v1/invoices/:id`. URL-encode the value; up to 100 characters; no query parameters." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/invoices/:id",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Fetches a single invoice by id.",
          examples: {
            curl: `curl "$BASE_URL/invoices/$INVOICE_ID" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.status); // { data: Invoice }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "id": "6c4d2e81-0a3b-4c5d-9e7f-1a2b3c4d5e6f",
    "status": "authorized",
    "stage": "documents_ready",
    "documentsStatus": "ready",
    "accessKey": "35260712345678900000350010000000011000000019",
    "nfseNumber": 123
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Returns `404` if the invoice is not found in the account/environment. An `id` that is not a valid UUID returns `400` (`ERROR_BAD_REQUEST`)." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/invoices/:id/xml",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Downloads the XML of an authorized invoice.",
          examples: {
            curl: `curl "$BASE_URL/invoices/$INVOICE_ID/xml" \\
  -H "X-API-Key: $CORVO_API_KEY" --fail --output nfse.xml`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/xml\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
if (!res.ok) throw new Error(\`XML download failed: \${res.status}\`);
const xml = await res.text(); // raw XML, no JSON envelope`,
          },
          response: { label: "200 OK", json: "" },
          notes: [
            { kind: "callout", tone: "accent", body: "Returns raw XML with `Content-Type: application/xml` and `Content-Disposition: attachment; filename=\"nfse-<number-or-id>.xml\"` — no JSON envelope." },
            { kind: "callout", tone: "warn", body: "The invoice must be `authorized`, otherwise `404`. Availability also depends on document storage." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/invoices/:id/pdf",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Downloads the PDF of an authorized invoice.",
          examples: {
            curl: `curl "$BASE_URL/invoices/$INVOICE_ID/pdf" \\
  -H "X-API-Key: $CORVO_API_KEY" --fail --output nota.pdf`,
            node: `import { writeFile } from "node:fs/promises";

const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/pdf\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
if (!res.ok) throw new Error(\`PDF download failed: \${res.status}\`);
await writeFile("nfse.pdf", Buffer.from(await res.arrayBuffer()));`,
          },
          response: { label: "200 OK", json: "" },
          notes: [
            { kind: "callout", tone: "accent", body: "Returns PDF bytes with `Content-Type: application/pdf` and `Content-Disposition: inline; filename=\"nfse-<number-or-id>.pdf\"` — no JSON envelope." },
            { kind: "callout", tone: "warn", body: "The invoice must be `authorized`, otherwise `404`. Availability also depends on document storage." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/companies/:companyId/invoice-package",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Downloads the month package for the accountant: a ZIP with `xml/`, `pdf/` and `resumo.csv`.",
          examples: {
            curl: `curl "$BASE_URL/companies/$COMPANY_ID/invoice-package?month=2026-10" \\
  -H "X-API-Key: $CORVO_API_KEY" --fail --output nfse-2026-10.zip`,
            node: `import { writeFile } from "node:fs/promises";

const res = await fetch(\`\${BASE_URL}/companies/\${process.env.COMPANY_ID}/invoice-package?month=2026-10\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
if (!res.ok) throw new Error(\`Package download failed: \${res.status}\`);
await writeFile("nfse-2026-10.zip", Buffer.from(await res.arrayBuffer()));`,
          },
          response: { label: "200 OK", json: "" },
          notes: [
            { kind: "callout", tone: "accent", body: "Query: `month=YYYY-MM` (required, matches the invoice competence date) and `include=xml,pdf` (default both; `xml` or `pdf` alone makes a smaller package). Returns the ZIP as a stream, with `Content-Type: application/zip` and no JSON envelope." },
            { kind: "callout", tone: "accent", body: "The ZIP holds `xml/` and `pdf/` (one file per invoice, named by the 6-digit number; cancelled invoices are prefixed `cancelada-`) and `resumo.csv`, always the last file: a ZIP without it is incomplete. `resumo.csv` has 14 columns, `;` separator, decimal comma, UTF-8 with BOM. Invoices whose documents are not ready, or cannot be read, are listed in it with `pendente` or `indisponível` in the `Documentos` column." },
            { kind: "callout", tone: "warn", body: "Only `authorized` and `cancelled` invoices enter. A month with none returns `404` (`PACKAGE_EMPTY`); more than 500 returns `422` (`PACKAGE_TOO_LARGE`, with `count` and `limit`). Limited to 10 packages per hour per workspace (`429`). `GET /v1/companies/:companyId/invoice-package/summary?month=YYYY-MM` returns the count and total without building the ZIP." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/invoices/:id/events",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Fetches the status history of an invoice, oldest first. Paginated like any list (`limit`, `cursor`).",
          examples: {
            curl: `curl "$BASE_URL/invoices/$INVOICE_ID/events" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/events\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: events, pagination } = await res.json(); // { data: InvoiceEvent[], pagination }
console.log(events.length, pagination.hasMore);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "e1d2c3b4-5a6f-4b7c-8d9e-0f1a2b3c4d5e",
      "invoiceId": "6c4d2e81-0a3b-4c5d-9e7f-1a2b3c4d5e6f",
      "fromStatus": "queued",
      "toStatus": "authorized",
      "reason": null,
      "createdAt": "2026-10-10T12:01:00.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": false,
    "nextCursor": null
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Fields: `id`, `invoiceId`, `fromStatus` (string or null), `toStatus`, `reason` (string or null), `createdAt`." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices/:id/download-url",
          scopes: ["full_access", "invoices_view", "invoices_read_write"],
          success: "200 OK",
          summary: "Generates a short-lived signed URL for the invoice documents.",
          params: {
            rows: [
              { name: "format", type: "string", required: true, description: "`\"pdf\"` or `\"xml\"`." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices/$INVOICE_ID/download-url" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "format": "pdf" }'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/download-url\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ format: "pdf" }),
});
const body = await res.json();
console.log(body.data.downloadUrl); // { data: { downloadUrl, expiresAt, fileName, mimeType } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "downloadUrl": "https://storage.example.com/documento-assinado",
    "expiresAt": "2026-10-10T15:00:00.000Z",
    "fileName": "nfse-123.pdf",
    "mimeType": "application/pdf"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "The response comes with `Cache-Control: no-store`. The URL is valid for 3600 seconds at the storage. Use it directly and protect it as a temporary credential." },
            { kind: "callout", tone: "warn", body: "The invoice must be authorized and have `documentsReadyAt`, otherwise `409`. Missing invoice: `404`. Storage unavailable: `503`." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices/:id/email",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "202 Accepted",
          summary: "Requests email delivery of the invoice, by default to the address stored in `customerSnapshot.email`. Send `{ \"email\": \"someone@example.com\" }` in the body to use another recipient (for example to resend to a corrected address). The invoice must be authorized with documents ready.",
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices/$INVOICE_ID/email" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H 'Idempotency-Key: pedido_123_email'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/email\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Idempotency-Key": "pedido_123_email",
  },
});
const body = await res.json();
console.log(body.data.status); // { data: { emailId, status } }`,
          },
          response: {
            label: "202 Accepted",
            json: `{
  "data": {
    "emailId": "pedido_123_email",
    "status": "queued"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Optional `Idempotency-Key` header: 1–64 characters, letters, numbers, `_` and `-` only. Deduplication checks for the existence of this invoice/key job in the queue." },
            { kind: "callout", tone: "warn", body: "The same route sends an NF-e or NFC-e again (the XML and the DANFE or DANFCE). `202` does not confirm delivery. On a repeat request the status may reflect the last state of the email. Errors: `404` invoice missing; `409` documents not ready; `422` customer without email or invalid idempotency key." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/invoices/:id/cancel",
          scopes: ["full_access", "invoices_issue", "invoices_read_write"],
          success: "200 OK / 202 Accepted",
          summary: "Cancels an invoice. A `queued` invoice (scheduled or not yet processed) is cancelled immediately; an `authorized` NFS-e moves to `cancelling` while event 101101 is sent to the Sefin. A `processing` invoice (being issued) registers the request: `202`, still `processing`, with `cancellationRequestedAt` set.",
          examples: {
            curl: `curl -X POST "$BASE_URL/invoices/$INVOICE_ID/cancel" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H 'Content-Type: application/json' \\
  -d '{"reason":"issue_error","description":"Service amount was informed incorrectly"}'`,
            node: `const res = await fetch(\`\${BASE_URL}/invoices/\${process.env.INVOICE_ID}/cancel\`, {
  method: "POST",
  headers: { "X-API-Key": process.env.CORVO_API_KEY, "Content-Type": "application/json" },
  body: JSON.stringify({ reason: "issue_error", description: "Service amount was informed incorrectly" }),
});
const body = await res.json();
console.log(res.status, body.data.status); // 202 "cancelling"`,
          },
          response: {
            label: "202 Accepted",
            json: `{
  "data": {
    "id": "6f1c0e2a-4b7d-4c1e-9a55-2b8f7c3d9e10",
    "status": "cancelling",
    "stage": "completed",
    "cancellationReason": "issue_error",
    "cancellationDescription": "Service amount was informed incorrectly",
    "cancelledAt": null,
    "cancellationRequestedAt": null
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "`reason`: `issue_error`, `service_not_provided` or `other`. `description` is required (15–255 characters) for an authorized NFS-e and optional for a queued invoice. A `processing` invoice also requires `description`; once it is authorized it is cancelled automatically at the Sefin and the credit is not refunded, and if the emission ends `rejected` or `failed` the request is discarded and the reservation refunded as usual. Repeating the request for a `processing` (first request wins), `cancelling` or `cancelled` invoice returns its current state." },
            { kind: "callout", tone: "warn", body: "`202` does not confirm the cancellation: wait for `nfse.invoice.cancelled` or `nfse.invoice.cancellation_rejected` (the invoice returns to `authorized` with `lastErrorCode`). Cancelling an issued NFS-e does not refund the credit; cancelling a queued invoice releases the live reservation. Errors: `404` invoice missing; `409` `ERROR_INVOICE_NOT_CANCELLABLE` (e.g. `retry_pending`, `reconciliation_required`, `manual_review`); `422` `ERROR_INVALID_CANCELLATION_REASON`. If another request already cancelled the invoice, the current state is returned." },
          ],
        },
        ...invoiceToolsBlocks("en"),
      ],
    },
    webhooks: {
      title: "Webhooks",
      description: "Register webhook configurations and inspect deliveries.",
      blocks: [
        {
          kind: "text",
          body: "Permissions: `webhooks.view` for fetches; `webhooks.manage` for registration, deletion, test and retry.",
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/webhooks",
          scopes: ["full_access", "invoices_read_write"],
          success: "200 OK",
          summary: "Lists the webhook configurations of the account.",
          examples: {
            curl: `curl "$BASE_URL/webhooks" -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: configs, pagination } = await res.json(); // { data: [...], pagination }
console.log(configs.length, pagination.hasMore);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "7b8c9d0e-1f2a-4b3c-8d5e-6f7a8b9c0d1e",
      "url": "https://integracao.example.com/webhooks/corvo",
      "events": [
        "nfse.invoice.authorized"
      ],
      "active": true,
      "createdAt": "2026-10-10T12:00:00.000Z",
      "updatedAt": "2026-10-10T12:00:00.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": false,
    "nextCursor": null
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "The listing never returns `secret`." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/webhooks",
          scopes: ["full_access"],
          success: "201 Created",
          summary: "Registers a webhook configuration.",
          params: {
            rows: [
              { name: "url", type: "string", required: true, description: "Must use HTTP or HTTPS and must not point to private/loopback/link-local hosts." },
              { name: "events", type: "string[]", required: true, description: "Non-empty array containing only accepted public events (list below)." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/webhooks" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": "https://integracao.example.com/webhooks/corvo",
    "events": [
      "nfse.invoice.authorized",
      "nfse.invoice.documents_ready",
      "nfse.invoice.email_sent",
      "nfse.invoice.email_failed"
    ]
  }'`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    url: "https://integracao.example.com/webhooks/corvo",
    events: [
      "nfse.invoice.authorized",
      "nfse.invoice.documents_ready",
      "nfse.invoice.email_sent",
      "nfse.invoice.email_failed",
    ],
  }),
});
const body = await res.json();
console.log(body.data.secret); // store the secret now — it is not returned again`,
          },
          response: {
            label: "201 Created",
            json: `{
  "data": {
    "id": "7b8c9d0e-1f2a-4b3c-8d5e-6f7a8b9c0d1e",
    "url": "https://integracao.example.com/webhooks/corvo",
    "events": [
      "nfse.invoice.authorized"
    ],
    "active": true,
    "secret": "whsec_...",
    "createdAt": "2026-10-10T12:00:00.000Z",
    "updatedAt": "2026-10-10T12:00:00.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Store the secret at creation time — it never comes back in the listing. `active` starts as `true`." },
          ],
        },
        { kind: "heading", level: 2, body: "Subscribed events" },
        {
          kind: "list",
          items: [
            "`nfse.invoice.authorized`",
            "`nfse.invoice.rejected`",
            "`nfse.invoice.failed`",
            "`nfse.invoice.reconciliation_required`",
            "`nfse.invoice.manual_review`",
            "`nfse.invoice.documents_ready`",
            "`nfse.invoice.email_sent`",
            "`nfse.invoice.email_failed`",
            "`nfse.invoice.fiscal_discrepancy`",
            "`nfse.invoice.cancelled`",
            "`nfse.invoice.cancellation_rejected`",
            "`nfse.invoice.taker_rejected`",
          ],
        },
        {
          kind: "callout",
          tone: "warn",
          body: "`webhook.test` is used by the test route and cannot be included in the subscription array. Accepting an event at registration does not guarantee that every failure path of the current processing emits it; do not rely solely on `failed`/`reconciliation_required` without fetching the invoice.",
        },
        {
          kind: "endpoint",
          method: "DELETE",
          path: "/v1/webhooks/:id",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Deletes a webhook configuration.",
          examples: {
            curl: `curl -X DELETE "$BASE_URL/webhooks/$WEBHOOK_ID" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks/\${process.env.WEBHOOK_ID}\`, {
  method: "DELETE",
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.deleted); // { data: { deleted: true } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "deleted": true
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Returns `404` if the configuration is not present in the account." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/webhooks/:id/test",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Sends a `webhook.test` event — always with environment `test` — to the registered URL.",
          examples: {
            curl: `curl -X POST "$BASE_URL/webhooks/$WEBHOOK_ID/test" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks/\${process.env.WEBHOOK_ID}/test\`, {
  method: "POST",
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.sent); // { data: { sent: true } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "sent": true
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "`{ \"sent\": true }` is returned when your endpoint answers `2xx`. Otherwise the response is still `200` with `{ \"sent\": false, \"statusCode\": 405, \"error\": \"...\" }` (`statusCode` is `null` if the endpoint could not be reached). A failed test attempt does not schedule the normal retries." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/webhooks/deliveries",
          scopes: ["full_access", "invoices_read_write"],
          success: "200 OK",
          summary: "Lists webhook deliveries, newest first.",
          params: {
            rows: [
              { name: "hours", type: "number", required: false, description: "Window in hours (default `24`); it stays fixed on following pages." },
              { name: "limit", type: "integer", required: false, description: "Defaults to `50`; accepts integers from 1 to 1000 (an invalid value returns `400`)." },
              { name: "cursor", type: "string", required: false, description: "`nextCursor` from the previous page, keeping the same filters." },
              { name: "environment", type: "string", required: false, description: "`test` or `live`." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/webhooks/deliveries?hours=24&limit=50" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks/deliveries?hours=24&limit=50\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: deliveries, pagination } = await res.json(); // { data: WebhookDelivery[], pagination }
console.log(deliveries.length, pagination.nextCursor);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "c1d2e3f4-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
      "webhookConfigId": "7b8c9d0e-1f2a-4b3c-8d5e-6f7a8b9c0d1e",
      "eventType": "nfse.invoice.authorized",
      "environment": "test",
      "url": "https://integracao.example.com/webhooks/corvo",
      "statusCode": 200,
      "status": "sent",
      "durationMs": 120,
      "retryCount": 0,
      "createdAt": "2026-10-10T12:00:05.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": true,
    "nextCursor": "eyJ2IjoxLCJjcmVhdGVkQXQiOiIyMDI2LTEwLTA5VDEyOjAwOjAwLjAwMDAwMFoiLCJpZCI6IjNmMWM4YTkwIn0"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Fields include `id`, `webhookConfigId`, `eventType`, `environment`, `url`, `payload?`, `statusCode?`, `responseBody?`, `errorMessage?`, `status`, `durationMs?`, `retryCount`, `nextRetryAt?`, `lastError?`, `createdAt`. Delivery `status` values: `pending`, `sent`, `delayed`, `failed`, `manual_retry`. Without `?environment`, the listing may return both environments of the account." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/webhooks/deliveries/stats",
          scopes: ["full_access", "invoices_read_write"],
          success: "200 OK",
          summary: "Fetches delivery statistics for the recent window.",
          params: {
            rows: [
              { name: "hours", type: "number", required: false, description: "Defaults to `24`." },
              { name: "environment", type: "string", required: false, description: "`test` or `live`." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/webhooks/deliveries/stats?hours=24" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks/deliveries/stats?hours=24\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: stats } = await res.json(); // { data: { total, sent, ... } }
console.log(stats.total, stats.sent);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "total": 10,
    "sent": 7,
    "failed": 1,
    "pending": 1,
    "delayed": 1
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "The current implementation computes over up to 1000 recent deliveries. `manual_retry` counts toward `total` but has no counter of its own; the sum of the four counters can be smaller than `total`." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/webhooks/deliveries/:id/retry",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Schedules a new delivery attempt for a failed delivery.",
          examples: {
            curl: `curl -X POST "$BASE_URL/webhooks/deliveries/$DELIVERY_ID/retry" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/webhooks/deliveries/\${process.env.DELIVERY_ID}/retry\`, {
  method: "POST",
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.retried); // { data: { retried: true } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "retried": true
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Schedules the delivery with `status: manual_retry` and resets its counter — it does not mean the receiver already got the event. Returns `404` for a delivery missing from the account." },
          ],
        },
      ],
    },
    credits: {
      title: "Credits",
      description: "Balance, plans, history and one-off purchases (retired).",
      blocks: [
        {
          kind: "text",
          body: "All four operations require `credits.view` and the `full_access` scope.",
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/credits",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Fetches the credit balance of the account.",
          examples: {
            curl: `curl "$BASE_URL/credits" -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/credits\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.balance); // { data: { balance, planRemaining, avulsoBalance, hardLimit } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "balance": 100,
    "planRemaining": 0,
    "avulsoBalance": 0,
    "hardLimit": null
  }
}`,
          },
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/credits/plans",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Lists the available plans.",
          examples: {
            curl: `curl "$BASE_URL/credits/plans" -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/credits/plans\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: plans, pagination } = await res.json(); // { data: Plan[], pagination }
console.log(plans.length, pagination.hasMore);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "3ec51af3-c715-4755-95da-c9b0951973dd",
      "slug": "solo",
      "name": "Solo",
      "description": "Para quem emite poucas notas por mês",
      "monthlyCreditAllowance": 100,
      "dailyLimit": null,
      "maxActiveCompanies": 999999,
      "creditUnitPriceCents": 99,
      "throughputRps": 50,
      "includesWebhooks": true,
      "includesXmlDownload": true,
      "includesPdfDownload": true,
      "includesApiKeys": true,
      "supportTier": "email",
      "active": true,
      "createdAt": "2026-10-01T12:00:00.000Z",
      "updatedAt": "2026-10-01T12:00:00.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": false,
    "nextCursor": null
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Plan fields: `id`, `slug`, `name`, `description`, `monthlyCreditAllowance`, `dailyLimit` (number or null), `maxActiveCompanies`, `creditUnitPriceCents`, `throughputRps`, `includesWebhooks`, `includesXmlDownload`, `includesPdfDownload`, `includesApiKeys`, `supportTier`, `active`, `createdAt`, `updatedAt`. Slugs defined in the domain: `solo`, `equipe`, `empresa`, `escala` (and `free`, the internal no-plan placeholder); `supportTier`: `community`, `email`, `priority`. Use the returned catalog to identify available plans — do not hard-code prices in the integration." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/credits/history",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Lists credit transactions, newest first.",
          params: {
            rows: [
              { name: "cursor", type: "string", required: false, description: "`nextCursor` from the previous page, keeping the same filters." },
              { name: "limit", type: "integer", required: false, description: "Defaults to `50`; accepts integers from 1 to 1000 (an invalid value returns `400`)." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/credits/history?limit=50" \\
  -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/credits/history?limit=50\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const { data: txs, pagination } = await res.json(); // { data: CreditTransaction[], pagination }
console.log(txs.length, pagination.nextCursor);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "id": "f4e3d2c1-5b6a-4c7d-8e9f-0a1b2c3d4e5f",
      "amount": 100,
      "type": "purchase",
      "description": null,
      "createdAt": "2026-10-10T12:00:00.000Z"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": true,
    "nextCursor": "eyJ2IjoxLCJjcmVhdGVkQXQiOiIyMDI2LTEwLTA5VDEyOjAwOjAwLjAwMDAwMFoiLCJpZCI6IjNmMWM4YTkwIn0"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "`type`: `purchase`, `subscription_charge`, `topup`, `invoice_authorized`, `invoice_rejected`, `expiration`, `message_sent`, `refund`, `adjustment`, `bonus`. `source`: `subscription`, `avulso`, `bonus`. Fields ending in `Cents` use cents; `amount` here is credits, not currency." },
          ],
        },
        creditsPreviewBlock("en"),
      ],
    },
    billing: {
      title: "Billing & quotas",
      description: "Plan, consumption, availability and plan changes.",
      blocks: [
        {
          kind: "text",
          body: "Fetches require `billing.view`; changes require `billing.manage`. All operations use `full_access`.",
        },
        { kind: "heading", level: 3, body: "Two quotas per period" },
        { kind: "text", body: "Each plan has one quota of service invoices (NFS-e) and another of NF-e and NFC-e together. Solo: 100 and 500. Equipe: 250 and 2,000. Empresa: 1,200 and 4,000. Escala: unlimited, under the fair use policy of the terms. One quota never uses the other. When the quota of a type runs out (or there is no plan), single notes pay: 1 single note (R$ 0,99) is worth 1 NFS-e or 10 NF-e/NFC-e. On the first NF-e or NFC-e without quota, 1 single note opens a pack of 10, which never expires. A rejected invoice gives the unit back to the quota or the pack it came from. Test invoices use none of this." },
        { kind: "callout", tone: "accent", body: "The fields that already existed (`balance`, `planRemaining`, `hardLimit`, `creditsRemaining`, `monthlyAllowance`, `canEmit`) are about service invoices. Each type comes in `services` and `products` (`included`, `used`, `reserved`, `remaining`, `unlimited`), and `packRemaining` is what is left of the packs. Without a limit, `unlimited` is `true`, `included` and `remaining` of the type are `null` and the old numeric fields show `999999`." },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/billing/plan",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Fetches the current plan and its consumption.",
          examples: {
            curl: `curl "$BASE_URL/billing/plan" -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/billing/plan\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.plan.slug); // { data: { plan, subscription, usage } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "plan": {
      "slug": "solo",
      "name": "Solo",
      "monthly_allowance": 100,
      "product_note_allowance": 500,
      "unlimited_notes": false,
      "daily_limit": null,
      "max_active_companies": 999999,
      "monthly_price_cents": 5990
    },
    "usage": {
      "hard_limit": 100,
      "avulso_balance": 0,
      "credits_used": 10,
      "credits_reserved": 2,
      "credits_remaining": 88,
      "monthly_allowance": 100,
      "unlimited": false,
      "services": { "included": 100, "used": 10, "reserved": 2, "remaining": 88, "unlimited": false },
      "products": { "included": 500, "used": 40, "reserved": 0, "remaining": 460, "unlimited": false },
      "pack_remaining": 0,
      "notes_emitted": 52,
      "daily_usage": 3,
      "daily_limit": null,
      "active_companies": 1,
      "max_active_companies": 999999,
      "period_start": "2026-10-01T00:00:00.000Z",
      "period_end": "2026-10-31T23:59:59.000Z"
    },
    "subscription": {
      "status": "active",
      "paid_until": "2026-10-31T23:59:59.000Z",
      "cancel_at_period_end": false,
      "scheduled_plan": null,
      "blocked": false
    }
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Values are illustrative. This route uses snake_case, unlike `billing/usage`. If no plan is found after resolution: `404`." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/billing/usage",
          scopes: ["full_access"],
          success: "200 OK",
          summary: "Fetches quota availability for issuance.",
          examples: {
            curl: `curl "$BASE_URL/billing/usage" -H "X-API-Key: $CORVO_API_KEY"`,
            node: `const res = await fetch(\`\${BASE_URL}/billing/usage\`, {
  headers: { "X-API-Key": process.env.CORVO_API_KEY },
});
const body = await res.json();
console.log(body.data.canEmit); // { data: QuotaStatus }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "canEmit": true,
    "creditsRemaining": 88,
    "creditsUsed": 10,
    "creditsReserved": 2,
    "monthlyAllowance": 100,
    "unlimited": false,
    "services": { "included": 100, "used": 10, "reserved": 2, "remaining": 88, "unlimited": false },
    "products": { "included": 500, "used": 40, "reserved": 0, "remaining": 460, "unlimited": false, "canEmit": true },
    "packRemaining": 0,
    "dailyUsage": 3,
    "dailyLimit": null,
    "activeCompanies": 1,
    "maxActiveCompanies": 10,
    "periodStart": "2026-10-01T00:00:00.000Z",
    "periodEnd": "2026-10-31T23:59:59.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "QuotaStatus: `canEmit` (boolean), `reason?`, `creditsRemaining`, `creditsUsed`, `creditsReserved`, `monthlyAllowance`, `dailyUsage`, `dailyLimit` (number or null), `activeCompanies`, `maxActiveCompanies`, `periodStart`, `periodEnd` (dates or null). Defined `reason` values: `no_credits`, `daily_limit_exceeded`, `company_limit_exceeded`, `plan_blocked`. The current check derives `canEmit` from credits, the daily limit and plan activity — it is not a guarantee that a company's fiscal data/certificate is ready. Quota fetches can initialize the default plan and refresh an expired period." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/billing/upgrade",
          scopes: ["dashboard"],
          success: "200 OK",
          summary: "Schedules the switch to the target plan on the subscription.",
          params: {
            rows: [
              { name: "plan_slug", type: "string", required: true, description: "Slug of the target plan, e.g. `\"equipe\"`." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/billing/upgrade" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "plan_slug": "equipe" }'`,
            node: `const res = await fetch(\`\${BASE_URL}/billing/upgrade\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ plan_slug: "equipe" }),
});
const body = await res.json();
console.log(body.data.scheduled_plan); // { data: { scheduled_plan, effective_at } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "scheduled_plan": "equipe",
    "effective_at": "2026-11-01T00:00:00.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Dashboard-only route: API keys have no access (`403`). Requires an active subscription (`409` otherwise) and returns `scheduled_plan` and `effective_at`; checkout and the billing portal also live in the dashboard." },
          ],
        },
        {
          kind: "endpoint",
          method: "POST",
          path: "/v1/billing/downgrade",
          scopes: ["dashboard"],
          success: "200 OK",
          summary: "Schedules a plan change for the end of the period.",
          params: {
            rows: [
              { name: "plan_slug", type: "string", required: true, description: "Slug of the target plan, e.g. `\"solo\"`." },
            ],
          },
          examples: {
            curl: `curl -X POST "$BASE_URL/billing/downgrade" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "plan_slug": "solo" }'`,
            node: `const res = await fetch(\`\${BASE_URL}/billing/downgrade\`, {
  method: "POST",
  headers: {
    "X-API-Key": process.env.CORVO_API_KEY,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ plan_slug: "solo" }),
});
const body = await res.json();
console.log(body.data.scheduled_plan); // { data: { scheduled_plan, effective_at } }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "scheduled_plan": "solo",
    "effective_at": "2026-11-01T00:00:00.000Z"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "Dashboard-only route: API keys have no access (`403`). Requires an active subscription (`409` otherwise) and returns `scheduled_plan` and `effective_at`; checkout and the billing portal also live in the dashboard." },
          ],
        },
        { kind: "heading", level: 2, body: "Public plan catalog" },
        { kind: "text", body: "These three routes need no API key or session: use them to show prices on your own site or to size a plan. Amounts are in cents (`...Cents`) and the only cycle is `monthly`; any other `cycle` returns `400`." },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/plans",
          scopes: ["public"],
          success: "200 OK",
          summary: "Lists the plans with their monthly price and allowance.",
          params: {
            rows: [
              { name: "cycle", type: "string", required: false, description: "`monthly` (default) or `annual`." },
              { name: "limit", type: "integer", required: false, description: "Defaults to `50`; integer from 1 to 1000." },
              { name: "cursor", type: "string", required: false, description: "`nextCursor` from the previous page." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/plans"`,
            node: `const res = await fetch(\`\${BASE_URL}/plans\`);
const { data: plans, pagination } = await res.json(); // { data: PlanQuote[], pagination }
console.log(plans.map((p) => p.slug), pagination.hasMore);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": [
    {
      "slug": "solo",
      "name": "Solo",
      "monthlyAllowance": 100,
      "productNoteAllowance": 500,
      "unlimited": false,
      "basePriceCents": 5990,
      "monthlyEquivalentCents": 5990,
      "chargeTotalCents": 5990,
      "currency": "BRL"
    }
  ],
  "pagination": {
    "limit": 50,
    "hasMore": false,
    "nextCursor": null
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "accent", body: "Ordered from the lowest to the highest price. `monthlyAllowance` is the service invoices per month and `productNoteAllowance` the NF-e and NFC-e together. On Escala, `unlimited` is `true`, `monthlyAllowance` is `999999` and `productNoteAllowance` is `null`. This is the pricing view; `GET /v1/credits/plans` returns the limits and features of the plan." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/plans/:slug",
          scopes: ["public"],
          success: "200 OK",
          summary: "Fetches the price of one plan.",
          params: {
            rows: [
              { name: "cycle", type: "string", required: false, description: "`monthly` (default) or `annual`." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/plans/equipe"`,
            node: `const res = await fetch(\`\${BASE_URL}/plans/equipe\`);
const body = await res.json();
console.log(body.data.chargeTotalCents); // { data: PlanQuote }`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "slug": "equipe",
    "name": "Equipe",
    "monthlyAllowance": 250,
    "productNoteAllowance": 2000,
    "unlimited": false,
    "basePriceCents": 11990,
    "monthlyEquivalentCents": 11990,
    "chargeTotalCents": 11990,
    "currency": "BRL"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "`slug` is `solo`, `equipe`, `empresa` or `escala`. An unknown plan returns `404`." },
          ],
        },
        {
          kind: "endpoint",
          method: "GET",
          path: "/v1/plans/recommend",
          scopes: ["public"],
          success: "200 OK",
          summary: "Cheapest way to cover a month of service invoices and of NF-e/NFC-e: a plan, a plan plus single notes, or single notes only.",
          params: {
            rows: [
              { name: "notes", type: "integer", required: true, description: "Service invoices (NFS-e) per month, from 0 to 1000000." },
              { name: "products", type: "integer", required: false, description: "NF-e and NFC-e per month, together, from 0 to 1000000 (default `0`). `notes` and `products` cannot both be `0`." },
              { name: "cycle", type: "string", required: false, description: "`monthly` (default) or `annual` (30% off, paid once a year)." },
            ],
          },
          examples: {
            curl: `curl "$BASE_URL/plans/recommend?notes=250&products=800"`,
            node: `const res = await fetch(\`\${BASE_URL}/plans/recommend?notes=250&products=800\`);
const body = await res.json();
console.log(body.data.option.planSlug, body.data.option.totalCents);`,
          },
          response: {
            label: "200 OK",
            json: `{
  "data": {
    "notes": 250,
    "products": 800,
    "cycle": "monthly",
    "option": { "planSlug": "equipe", "avulsoUnits": 0, "totalCents": 11990 },
    "alternatives": [
      { "planSlug": "empresa", "avulsoUnits": 0, "totalCents": 23990 }
    ],
    "currency": "BRL"
  }
}`,
          },
          notes: [
            { kind: "callout", tone: "warn", body: "`planSlug: null` means no plan, single notes only. `totalCents` is the cost per month in the chosen cycle. Single notes cost R$ 0,99 and are sold in lots of at least 3, so `avulsoUnits` is `0` or at least `3`. There is no overage billing. An invalid `notes` returns `400`. A single note is worth 1 service invoice or 10 NF-e/NFC-e." },
          ],
        },
      ],
    },
    "async-issuance": {
      title: "Async issuance",
      description: "How issuance processing, tracking and idempotent retries work.",
      blocks: [
        {
          kind: "text",
          body: "`POST /v1/invoices` responds immediately: a `202` with the invoice in an early status (`queued`, then `processing`/`pending`) means the request was registered and queued — not that the fiscal authority authorized it. Actual processing is asynchronous.",
        },
        { kind: "heading", level: 2, body: "Tracking" },
        {
          kind: "list",
          items: [
            "Poll `GET /v1/invoices/:id` and follow `status`/`stage` until `authorized` (or a terminal failure).",
            "Fetch the transition history with `GET /v1/invoices/:id/events`.",
            "Subscribe to webhooks (`nfse.invoice.authorized`, `nfse.invoice.documents_ready`, etc.) to avoid polling.",
            "Check `GET /v1/billing/usage` (`canEmit`) before issuing again.",
          ],
        },
        {
          kind: "callout",
          tone: "warn",
          body: "Fiscal statuses: `queued`, `processing`, `authorized`, `rejected`, `retry_pending`, `reconciliation_required`, `manual_review`, `failed`, `cancelling`, `cancelled`. Do not treat authorization as immediate availability of every document — wait for `documentsStatus: \"ready\"` before generating URLs and requesting emails.",
        },
        { kind: "heading", level: 2, body: "Idempotency-Key" },
        {
          kind: "text",
          body: "The `Idempotency-Key` header is optional on issuance and email requests, but recommended — it makes retries safe. Use a stable key per business operation (e.g. the order id in your system) and keep the same key and the same payload on every retry.",
        },
        {
          kind: "text",
          body: "The same key, account and environment with content equivalent to the computed hash recovers the same invoice; different content returns `409` (`ERROR_IDEMPOTENCY_CONFLICT`). The hash is computed before fiscal normalization, with canonical JSON keys and the competence date — do not change how fields are represented between retries (a CNPJ with and without punctuation can produce different hashes).",
        },
        {
          kind: "callout",
          tone: "warn",
          body: "Without the header there is no deduplication — a naive retry after a timeout can emit the same NFS-e twice.",
        },
        {
          kind: "code",
          label: "javascript",
          language: "js",
          code: `const key = \`pedido_\${pedidoId}_emissao\`; // stable per business operation

async function issueWithRetry(buildBody, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(\`\${BASE_URL}/invoices\`, {
      method: "POST",
      headers: {
        "X-API-Key": process.env.CORVO_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify(buildBody()),
    });
    if (res.status === 409) {
      // ERROR_IDEMPOTENCY_CONFLICT — payload differs; fix the data, don't retry
      throw new Error("Idempotency conflict: payload changed between retries");
    }
    if (res.status < 500) return res.json(); // success or client error — no retry
    await new Promise((r) => setTimeout(r, 2000 * 2 ** i)); // backoff on 5xx
  }
  throw new Error("Issuance request failed after retries");
}`,
        },
        {
          kind: "callout",
          tone: "accent",
          body: "Retry with backoff only on `429`/`503`, with the same payload and the same `Idempotency-Key`. Do not repeat validation errors without fixing the data.",
        },
      ],
    },
    pagination: {
      title: "Pagination",
      description: "Opaque cursor pagination on every list endpoint.",
      blocks: [
        {
          kind: "text",
          body: "Every listing returns `{ \"data\": [...], \"pagination\": { \"limit\", \"hasMore\", \"nextCursor\" } }`. There is no `page`, `pageSize`, `offset` or `total`.",
        },
        { kind: "heading", level: 2, body: "How to paginate" },
        {
          kind: "list",
          items: [
            "First call: `GET /v1/companies?limit=50`. `limit` accepts integers from 1 to 1000 (default `50`); invalid values return `400` with `ERROR_INVALID_LIMIT`, never silently truncated.",
            "Next pages: send `cursor=<nextCursor>` keeping exactly the same filters. You may change `limit` between pages.",
            "At the end, `hasMore` is `false` and `nextCursor` is `null`. An empty list returns `data: []`.",
            "The cursor is opaque and versioned: do not edit, build or reuse it on another collection, tenant or filter (`400` with `ERROR_INVALID_CURSOR`).",
            "Reads use current data with no snapshot between requests: items inserted later do not show up when continuing a descending listing, and a cursor keeps working if its record is deleted.",
          ],
        },
        {
          kind: "code",
          label: "javascript",
          language: "js",
          code: `async function listAllCompanies() {
  const all = [];
  let cursor;

  do {
    const url = new URL(\`\${BASE_URL}/companies\`);
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);

    const res = await fetch(url, {
      headers: { "X-API-Key": process.env.CORVO_API_KEY },
    });
    const { data, pagination } = await res.json();
    all.push(...data);
    cursor = pagination.hasMore ? pagination.nextCursor : undefined;
  } while (cursor);

  return all;
}`,
        },
        {
          kind: "callout",
          tone: "warn",
          body: "For webhook deliveries (`GET /v1/webhooks/deliveries`) the `hours` window stays fixed on the following pages. Invoice events are ascending; plans keep the commercial order; the other listings are descending by creation date.",
        },
      ],
    },
    "receiving-webhooks": {
      title: "Receiving webhooks",
      description: "Outbound request format, event types, retries and signature verification.",
      blocks: [
        {
          kind: "text",
          body: "Corvo sends a JSON POST to your registered URL. Respond with HTTP 2xx within 10 seconds; enqueue slow work in your receiver.",
        },
        { kind: "heading", level: 2, body: "Request format" },
        {
          kind: "list",
          items: [
            "Method: `POST`.",
            "Headers: `Content-Type: application/json`, `X-Corvo-Signature: sha256=<hex>`.",
            "Body: a JSON envelope with `id`, `type`, `environment`, `createdAt` and `data`.",
          ],
        },
        {
          kind: "code",
          label: "json",
          language: "json",
          code: `{
  "id": "evt_identifier",
  "type": "nfse.invoice.authorized",
  "environment": "test",
  "createdAt": "2026-10-10T14:00:00.000Z",
  "data": {
    "invoiceId": "INVOICE_UUID",
    "companyId": "COMPANY_UUID",
    "environment": "test",
    "status": "authorized",
    "documentsStatus": "pending",
    "emailStatus": null,
    "stage": "authorized",
    "accessKey": "ACCESS_KEY",
    "nfseNumber": 123
  }
}`,
        },
        {
          kind: "text",
          body: "`data` varies by event; in the fiscal flow it includes the invoice's identification and state. Authorization adds `accessKey`/`nfseNumber`, rejection adds `errorCode`/`errorMessage`, manual review adds `reason`, ready documents add `accessKey`/`nfseNumber`/`documentsReadyAt`, and a sent email adds `sentAt`. The test event carries `{ \"message\": \"This is a test webhook event\" }`.",
        },
        { kind: "heading", level: 2, body: "Event types" },
        {
          kind: "table",
          head: ["Event type", "When"],
          rows: [
            ["`nfse.invoice.authorized`", "The invoice was authorized; adds `accessKey`/`nfseNumber`."],
            ["`nfse.invoice.rejected`", "Authorization was rejected; adds `errorCode`/`errorMessage`."],
            ["`nfse.invoice.failed`", "Processing failed."],
            ["`nfse.invoice.reconciliation_required`", "Reconciliation is required."],
            ["`nfse.invoice.manual_review`", "Manual review is required; adds `reason`."],
            ["`nfse.invoice.documents_ready`", "Documents are ready; adds `accessKey`/`nfseNumber`/`documentsReadyAt`."],
            ["`nfse.invoice.email_sent`", "The notification email was sent; adds `sentAt`."],
            ["`nfse.invoice.email_failed`", "The notification email failed."],
            ["`nfse.invoice.fiscal_discrepancy`", "`invoiceId`, `status` and `differences[]` (`field`, `local`, `authorized`, `delta`, `kind`): difference between Corvo's calculation and the authorized NFS-e, above R$ 0.01 per tax. The authorized XML is not changed."],
            ["`nfse.invoice.cancelled`", "The invoice was cancelled; adds `reason`. When it was cancelled directly on the national portal, it also adds `source: \"portal\"`."],
            ["`nfse.invoice.cancellation_rejected`", "The Sefin refused the cancellation; the invoice is `authorized` again; adds `errorCode` and `errorMessage`."],
            ["`nfse.invoice.taker_rejected`", "The taker rejected the invoice on the national portal; it stays `authorized`; adds `reason` (may be null) and `source: \"portal\"`."],
            ["`webhook.test`", "Sent by the test route; carries `{ \"message\": \"This is a test webhook event\" }`."],
          ],
        },
        {
          kind: "callout",
          tone: "warn",
          body: "Accepting an event at registration does not guarantee that every failure path of the current processing emits it; do not rely solely on `failed`/`reconciliation_required` without fetching the invoice. `webhook.test` cannot be subscribed.",
        },
        { kind: "heading", level: 2, body: "Signature verification" },
        {
          kind: "text",
          body: "The signature is the HMAC-SHA256 of the sent JSON body with the configuration's `secret`, in hex. Verify the raw received body bytes — do not parse and stringify before verifying.",
        },
        {
          kind: "code",
          label: "javascript",
          language: "js",
          code: `import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyWebhook(rawBody, signatureHeader, secret) {
  if (typeof signatureHeader !== "string") return false;
  const match = /^sha256=([a-f0-9]{64})$/.exec(signatureHeader);
  if (!match) return false;
  const received = Buffer.from(match[1], "hex");
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  return timingSafeEqual(received, expected);
}`,
        },
        {
          kind: "callout",
          tone: "warn",
          body: "Always compare in constant time (`timingSafeEqual`) and verify against the raw body bytes.",
        },
        { kind: "heading", level: 2, body: "Retries and delivery semantics" },
        {
          kind: "list",
          items: [
            "The outbox makes up to 5 attempts, with intervals after a failure of 60 seconds, 160 seconds, 15 minutes and 30 minutes; execution depends on the worker.",
            "Retries preserve the original payload — deduplicate by the event `id`.",
            "The receiver may get the same event again; the current signature has no separate verification timestamp, so deduplication on the receiver is required.",
            "Do not assume a global delivery order.",
          ],
        },
        {
          kind: "callout",
          tone: "accent",
          body: "Respond `2xx` quickly and process asynchronously: the 10-second window applies to the HTTP response, not to the work itself.",
        },
      ],
    },
    "integration-checklist": {
      title: "Integration checklist",
      description: "From the first test key to going live.",
      blocks: [
        {
          kind: "list",
          items: [
            "1. Get a `test` key with the right scope. Registering companies/certificates requires `full_access`; an `invoices_read_write` key can issue once the registration exists.",
            "2. Register or fetch the company in the corresponding environment (`POST /v1/companies`, `GET /v1/companies/:id`).",
            "3. Upload a valid A1 certificate matching the CNPJ (`POST /v1/companies/:companyId/certificates`), in `test` and again in `live`. The municipal registration is optional.",
            "4. Check readiness with `GET /v1/companies/:id` — `status` must be `ready` and `setupGaps` empty.",
            "5. Issue the first invoices in `test` with a stable `Idempotency-Key` and store `data.id`.",
            "6. Register a webhook (`POST /v1/webhooks`) and confirm delivery with `POST /v1/webhooks/:id/test`.",
            "7. Track status via `GET /v1/invoices/:id` or signed webhooks; generate download URLs and request email only after documents are ready — check `emailStatus` separately.",
          ],
        },
        {
          kind: "callout",
          tone: "accent",
          body: "Going live requires the company and its active certificate registered in `live`, and credits/quota available (`GET /v1/billing/usage` — `canEmit` must be `true`).",
        },
      ],
    },
    imports: importsPage("en"),
    municipalities: municipalitiesPage("en"),
    office: officePage("en"),
    ...nfePages("en"),
    "payment-integrations": {
      title: "Payment integrations",
      description: "Connect Woovi, AbacatePay, Stripe, PushinPay, Hotmart, Kiwify, Eduzz, Monetizze, Pagar.me, Mercado Pago or Asaas and issue the NFS-e automatically for every confirmed payment.",
      blocks: [
        {
          kind: "text",
          body: "Connect your payment platform account to Corvo. When a payment is confirmed, Corvo issues the NFS-e through the same path as the API: it checks the company and certificate, uses one plan credit and sends the invoice to the city.",
        },
        { kind: "heading", level: 2, body: "How it works" },
        {
          kind: "list",
          items: [
            "In the Corvo dashboard, open Integrations, choose the platform and connect your account. Copy the webhook URL shown during setup.",
            "Register that address in the payment platform dashboard. The platform then notifies Corvo for every payment.",
            "Corvo checks the notice's authentication, stores the event and answers right away. Processing happens in the background.",
            "If the payment is confirmed and a service rule exists, the invoice is issued. The competence date is the confirmation date (São Paulo time zone).",
            "The same payment never produces two invoices, even if the platform sends the notice again.",
            "When the notice carries no CPF/CNPJ (such as Pix Automático installments on Woovi), the sale waits for the details only once: when it is issued, Corvo remembers the customer of that subscription (on Asaas, of that customer id) and the following charges go out on their own. If a charge's e-mail differs from the remembered e-mail, the sale stops at `customer_memory_mismatch`. With nothing remembered, Corvo still looks in your customers for the single customer with the same e-mail; with none or more than one, the sale keeps waiting for the details.",
          ],
        },
        { kind: "heading", level: 2, body: "By platform" },
        { kind: "heading", level: 3, body: "Woovi" },
        {
          kind: "list",
          items: [
            "There is no required credential. Corvo generates an authentication token shown when you create the connection. Copy and save this token. The `test` environment uses the Woovi sandbox and `live` uses the production account.",
            "In Woovi, create a webhook with the connection `webhookUrl` and the paid charge event (`OPENPIX:CHARGE_COMPLETED`). Under HTTP headers, add an `Authorization` header with the `webhookToken` in the Value field.",
            "The invoice customer is the charge customer, never whoever paid the Pix.",
            "Optional credential: `appId`, the Woovi AppID (applications area, API/Plugins). A Pix Automático installment arrives without the payer; with the `appId`, Corvo asks the Woovi API (`GET /api/v1/transaction/{endToEndId}`, read-only) who paid that Pix and uses their CPF/CNPJ, so the sale goes out without asking for details. Without the `appId`, or if the lookup fails, the sale waits for the details once and Corvo remembers the subscription customer for the next installments.",
            "Each charge becomes one invoice, identified by its `correlationID`. The service description on the invoice is the charge `comment`; without one, the company default is used.",
            "Refunds: also select `PIX_TRANSACTION_REFUND_SENT_CONFIRMED` in the webhook. Corvo links the refund to the sale by the Pix `endToEndId`. A partial refund is ignored.",
          ],
        },
        { kind: "heading", level: 3, body: "AbacatePay" },
        {
          kind: "list",
          items: [
            "Credential: `apiKey`, an AbacatePay API v2 key (Integration > API > + New key) with the `CUSTOMER:READ` and `PRODUCT:READ` permissions. Corvo generates the `webhookSecret` and shows the full webhook URL when you create the connection. Copy and save that address.",
            "In AbacatePay, create a webhook: paste the `webhookUrl` in the URL field and secret shown when creating the connection in the Secret field, and select `checkout.completed` and `transparent.completed`. Corvo accepts the Standard Webhooks signature (`webhook-id`, `webhook-timestamp`, `webhook-signature`) and the legacy format (`?webhookSecret=`).",
            "The event `devMode` must match the connection environment: test events issue no invoice on a `live` connection, and the other way around.",
            "The webhook carries the CPF/CNPJ masked, so Corvo looks the customer up on AbacatePay with your key and uses the full document. If the customer has no document, the sale stays pending (`customer_tax_id_missing`), or is issued without a customer if the rule has `allowAnonymousCustomer`.",
            "A rule's `externalProductId` is the checkout item `id`. The service description on the invoice is the product name (Corvo looks it up with your key); without the `PRODUCT:READ` permission, the company default is used.",
            "Refunds: also select `checkout.refunded` and `transparent.refunded` in the webhook. Without automatic cancellation, a refund or dispute after the invoice opens the `refund_after_invoice` pendency and the invoice is not cancelled.",
          ],
        },
        { kind: "heading", level: 3, body: "PushinPay" },
        {
          kind: "list",
          items: [
            "There is no credential to provide. Corvo generates the `webhookSecret` (already inside the `webhookUrl`) and the `webhookToken`, shown only once when the connection is created. Copy and keep both. PushinPay does not sign its notices: authentication is the secret in the address plus the header carrying the token.",
            "Pass Corvo's `webhookUrl` as `webhook_url` when creating each charge in your system (Pix, boleto or recurring Pix). In the PushinPay panel, set the custom header `x-corvo-token` to the `webhookToken`.",
            "Everything arrives by webhook: Corvo never calls the PushinPay API. The notice carries no environment, email or description; the environment is the connection's, the service description comes from the rule or the company default, and the invoice is not emailed to the customer automatically.",
            "Each paid charge (`status: paid`) becomes one invoice, identified by its `id`. Each installment of a recurring charge has its own `id` and produces its own invoice.",
            "Refund: the reversal arrives with `status: canceled`. If the charge was already paid, Corvo treats it as a full refund (a partial refund cannot be told apart); if it was never paid, the notice is ignored. Disputes (MED) have no webhook and are not handled.",
          ],
        },
        { kind: "heading", level: 3, body: "Stripe" },
        {
          kind: "list",
          items: [
            "Credentials: `apiKey`, a restricted key (`rk_...`) with read-only access to Charges, Customers, Checkout Sessions and Invoices, and `webhookSigningSecret`, the endpoint `whsec_...`. Corvo generates the `webhookSecret` and shows the full webhook URL when you create the connection. Copy and save that address.",
            "Steps: (1) in Developers > API keys, create the read-only restricted key; (2) in Developers > Webhooks, add an endpoint with the `webhookUrl` and the events `charge.succeeded`, `charge.refunded` and `charge.dispute.created`; (3) copy the endpoint `whsec_...` and paste it in Corvo.",
            "Corvo checks the `Stripe-Signature` header (HMAC-SHA256, 5-minute tolerance) and the connection secret in the address.",
            "Each paid Charge becomes one invoice, identified by `stripe_charge:<id>`. Only `charge.succeeded` with `status` `succeeded` and `paid` true issues; Pix and boleto still pending are ignored. It works with Checkout, Payment Links, subscriptions and Pix on Stripe.",
            "BRL only: a charge in another currency is blocked with `unsupported_currency`.",
            "The event `livemode` must match the connection environment: test events issue no invoice on a `live` connection, and the other way around.",
            "The CPF/CNPJ comes from the customer (`tax_ids` `br_cpf` or `br_cnpj`) or from Checkout (`customer_details.tax_ids`). Turn on tax ID collection (`tax_id_collection`) in Checkout so the invoice goes out complete. Without a document, the sale stays pending (`customer_tax_id_missing`), or is issued without a customer if the rule has `allowAnonymousCustomer`.",
            "The service description on the invoice is the name of the Checkout or invoice items (up to 5); without them, the rule description or the company default is used.",
            "Refunds: only a full refund (`charge.refunded` with `refunded` true) is handled; a partial refund is ignored and the invoice stays as it is. A dispute (`charge.dispute.created`) only flags the sale, without cancelling.",
          ],
        },
        { kind: "heading", level: 3, body: "Kiwify" },
        {
          kind: "list",
          items: [
            "Credentials: `token`, the webhook token you choose in Kiwify (use a long random value), and optionally `invoiceValue` (`total` or `mine`). Corvo generates the `webhookSecret` and shows the full webhook URL when you create the connection. Copy and save that address.",
            "Steps: (1) in Kiwify, Apps > Webhooks, create a webhook with the `webhookUrl`, choosing the products; (2) set a token and paste the same token in Corvo, ticking the triggers `compra_aprovada`, `compra_reembolsada` and `chargeback`; (3) use \"Test Webhook\" to check. Do not include affiliate or co-production sales: the invoice covers your own sales only.",
            "Corvo checks the `?signature=` query (HMAC-SHA1 of the raw body, key = `token`, lowercase hex) and the connection secret in the address. Kiwify signs no timestamp, so a replay is stopped by `order_id` + `webhook_event_type`.",
            "Each approved purchase (`order_approved`, `order_status` `paid`) becomes one invoice, identified by `kiwify:<order_id>`. Each subscription charge has a new `order_id` and gets its own invoice; `subscription_renewed`, cancellations and free-trial events are ignored.",
            "BRL and Brazilian buyers only: another currency is blocked with `unsupported_currency`; with no CPF/CNPJ, an invalid document or a buyer from another country, the sale stays pending (`customer_tax_id_missing`), or is issued without a customer if the rule has `allowAnonymousCustomer`.",
            "Invoice amount: by default the total paid by the buyer (`Commissions.charge_amount`). With `invoiceValue` = `mine` it uses your share (`Commissions.my_commission`); if the notice has no such value, the sale goes to attention instead of using the total.",
            "Kiwify has no test mode: \"Test Webhook\" sends fake data. Run that test on a Corvo test connection, never on a production one.",
            "A refund and a chargeback link to the sale by `order_id`. With \"cancel invoice on refund\" on, a refund cancels the invoice; without it (and on a chargeback) the sale is only flagged (`refund_after_invoice`).",
          ],
        },
        { kind: "heading", level: 3, body: "Mercado Pago" },
        {
          kind: "list",
          items: [
            "Credentials: `accessToken`, the production Access Token of your Mercado Pago application (Your integrations > Production credentials), and `webhookSigningSecret`, the webhook secret signature. Corvo generates `webhookSecret` and shows the webhook address when the connection is created. Corvo only reads the payment; it does not charge, refund or change anything.",
            "Steps: (1) create the connection with the Access Token; (2) copy the webhook address; (3) in Mercado Pago, under Webhooks > Configure notifications, paste the address as the production URL and tick the `payment` event; (4) copy the secret signature Mercado Pago shows, paste it in Corvo and activate.",
            "Corvo checks the `x-signature` header (`ts` and `v1`, HMAC-SHA256 of `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`) and the connection secret in the address. The notice only carries the payment id: Corvo reads `GET /v1/payments/{id}` for the status, amount, buyer and items.",
            "Each approved payment (`approved`) becomes one invoice, identified by `mercadopago:<payment id>`. Pending, in-review or rejected payments do not issue; a redelivered notice is dropped.",
            "Only a payment with `operation_type` `regular_payment`, `recurring_payment` or `pos_payment` is a sale (without the field it counts as one). A transfer (`money_transfer`), a deposit to the account (`account_fund`), investment, money exchange, phone top-up and `payment_addition` neither issue nor ask for a tax ID: they are blocked with `seller_not_issuer`. The same happens when `collector_id` is another account, for instance when the connection owner is the buyer.",
            "The CPF/CNPJ comes from `payer.identification` (type CPF or CNPJ). Without it the sale waits in \"Pending sales\"; without an e-mail the invoice is issued and not e-mailed. BRL only: another currency is blocked with `unsupported_currency`.",
            "A full refund (`refunded`) and a chargeback (`charged_back`) link to the sale by payment id. With \"cancel invoice on refund\" on, the refund cancels the invoice; without it (and on a chargeback) the sale is only flagged (`refund_after_invoice`). A partial refund (`partially_refunded`) neither cancels the invoice nor issues another.",
            "An open claim (`in_mediation`) does not flag or cancel anything. If Corvo has not yet received the sale as paid, it waits and the invoice goes out when the payment is back to `approved`. If the sale was already paid (invoiced or waiting for data), nothing changes. If the claim ends in a refund or a chargeback, the item above applies.",
            "Use a test connection with the test Access Token and the test URL; the panel's \"Simulate\" button is recognized and ignored.",
          ],
        },
        { kind: "heading", level: 3, body: "Monetizze" },
        {
          kind: "list",
          items: [
            "Credentials: `chaveUnica`, the \"Chave única\" (unique key) of your Monetizze account, and optionally `invoiceValue` (`total` or `mine`). Corvo generates the `webhookSecret` and shows the full webhook URL when you create the connection. Copy and save that address.",
            "Steps: (1) in Monetizze, Ferramentas (Tools) > Postback, register a \"server to server\" postback with the `webhookUrl`, choosing the products; (2) copy the \"Chave única\" (at the bottom of the same screen) and paste it in Corvo; (3) tick the events Finalizada/Aprovada, Completa and Devolvida and make a test sale.",
            "Monetizze does not sign the postback: Corvo checks the `chave_unica` field of the body and the connection secret in the address, both in constant time. The body may arrive form-encoded (`application/x-www-form-urlencoded`, `venda[valor]=97.90`) or as JSON; both are accepted.",
            "Each sale with `venda.codigo_status` 2 (Finalizada/Aprovada) or 6 (Completa) becomes one invoice, identified by `monetizze:<venda.codigo>`; the two notices for the same sale produce a single invoice. Only the producer (`tipoPostback` 2) and co-producer (3) notices count; affiliate and system ones are ignored. Waiting (1), Cancelled (3), Blocked (5), abandoned checkouts and subscription status events are ignored.",
            "Invoice amount: by default the total paid (`venda.valor`). With `invoiceValue` = `mine` it uses your share (`venda.valorRecebido`); if the notice has no such value, the sale goes to attention instead of using the total. The amount is accepted as `1457.00`, `1.457,00`, `1,457.00`, `97` or `97.9`; an ambiguous value such as `1.457` goes to attention.",
            "Subscriptions: Corvo remembers the customer by the subscription code (`assinatura.codigo`). The next charge of the same subscription without a CPF/CNPJ uses the confirmed one; if the e-mail is different, the sale stops at `customer_memory_mismatch`.",
            "Buyer (`comprador`): name, e-mail, `cnpj_cpf` and address. The CPF/CNPJ only reaches the producer and co-producer, and only if the checkout asks for it; with none, an invalid document or a buyer from another country, the sale stays pending (`customer_tax_id_missing`), or is issued without a customer if the rule has `allowAnonymousCustomer`.",
            "Devolvida (`venda.codigo_status` 4) links to the sale by its code. With \"cancel invoice on refund\" on, it cancels the invoice; without it the sale is only flagged (`refund_after_invoice`). Monetizze's documentation lists no chargeback notice.",
            "Blocked (`venda.codigo_status` 5), which Monetizze describes as a disputed sale, is ignored: Corvo neither flags nor cancels anything. If the dispute ends in a return, the Devolvida notice follows the rule above.",
          ],
        },
        { kind: "heading", level: 3, body: "Hotmart" },
        {
          kind: "list",
          items: [
            "Credentials: `hottok`, the webhook token of your Hotmart account, and the `invoiceValue` option (\"Invoice amount\": `total` or `mine`). Corvo generates the `webhookSecret` and shows the full webhook URL when you create the connection. Copy and save that address.",
            "Steps: (1) in Tools > Webhook, add the `webhookUrl` for all products with the events purchase approved, purchase complete, refund, chargeback and protest; (2) copy the `hottok` and paste it in Corvo; (3) send a test from Hotmart.",
            "Hotmart does not sign the webhook: Corvo checks the `X-HOTMART-HOTTOK` header and the connection secret in the address, both in constant time. Events Corvo does not handle get a success response and are ignored, so Hotmart does not disable the webhook.",
            "Each paid purchase becomes one invoice, identified by `hotmart:<transaction>`. `PURCHASE_APPROVED` and `PURCHASE_COMPLETE` are the same sale and never issue twice. For subscriptions, each charge has its own `transaction` and issues one invoice.",
            "It only issues when `invoice_by` is `SELLER`. If Hotmart issues the invoice (`HOTMART` or `business_model` `R`), the sale is blocked with `seller_not_issuer`. Affiliate notices, with no buyer and no price, are ignored.",
            "BRL only. A foreign buyer, or a document that is not a CPF/CNPJ, goes to complete data (`customer_tax_id_missing`): Corvo never issues on its own for foreigners. The CPF/CNPJ only arrives if the checkout asks for it.",
            "Invoice amount: `total` uses the amount paid (`full_price`); `mine` (\"my share\") subtracts coproducer and affiliate commissions. If the notice has no commissions, the sale goes to attention and does not issue.",
            "A refund (`PURCHASE_REFUNDED`) and a chargeback (`PURCHASE_CHARGEBACK`) cancel the invoice only if the rule has automatic cancellation on; a partial refund is ignored. A protest (`PURCHASE_PROTEST`) only flags the sale, without cancelling.",
            "Hotmart does not report the environment in the notice: the environment chosen on the connection applies. The notice fields still need to be confirmed with a real notice.",
          ],
        },
        { kind: "heading", level: 3, body: "Pagar.me" },
        {
          kind: "list",
          items: [
            "Credentials: none required. Corvo generates the `webhookSecret` (already inside the `webhookUrl`), the `webhookUser` and the `webhookPassword` (basic authentication), shown only once when the connection is created. Copy and keep them.",
            "Steps: (1) in the Pagar.me Dashboard, under Settings > Webhooks, create a webhook with the `webhookUrl` and the events `order.paid`, `charge.refunded`, `order.canceled` and `chargeback.received`; (2) if there are user and password fields, fill them with the `webhookUser` and `webhookPassword`; (3) make a test sale. Corvo never calls the Pagar.me API: everything comes in the notice.",
            "Authentication: the Pagar.me v5 docs describe no webhook signature. Corvo requires the connection secret in the address (constant-time comparison); if the call carries basic authentication (`Authorization: Basic`), it must match the `webhookUser` and `webhookPassword`.",
            "Each paid order (`order.paid`, `status` `paid`) becomes one invoice, identified by `pagarme:<order id>`. The amount is the order total (`amount`, in cents, shipping and discounts included). Items come from `items` (description and quantity). The tax ID comes from `customer.document`; without it, or with a document that is not a CPF/CNPJ (`document_type`), the sale goes to \"Pending sales\" (`customer_tax_id_missing`). The address comes from `customer.address`, or the shipping address.",
            "BRL only: another currency is blocked with `unsupported_currency`. If the buyer has no e-mail, the invoice is issued without sending.",
            "A refund (`charge.refunded`) and a cancelled order (`order.canceled`) link to the sale by charge or order id and cancel the invoice only if the rule has automatic cancellation on. A chargeback (`chargeback.received`, and also the older `charge.chargedback`, which Pagar.me discontinued) only flags the sale (`refund_after_invoice`), without cancelling. A partial refund (`charge.partial_canceled`) is ignored.",
            "Order paid with more than one charge (for example two cards): a refund or chargeback of one charge changes neither the sale nor the invoice. The notice shows on the connection as a refund of a payment that is not a Corvo sale (`refund_sale_not_found`). Only `order.canceled` reaches the sale. If you refund every charge without canceling the order, cancel the invoice manually.",
            "The `chargeback.received` format and whether `document_type` and `customer.address` come in the notice still need to be confirmed with a real sale.",
          ],
        },
        { kind: "heading", level: 3, body: "Eduzz" },
        {
          kind: "list",
          items: [
            "Credentials: `secretKey`, the secret key you create in the Eduzz Console (Webhooks > Security). Corvo generates the `webhookSecret` and shows the full webhook URL when you create the connection. Copy and save that address.",
            "Steps: (1) in the Eduzz Console, create the secret key and paste it in Corvo; (2) create the webhook with the `webhookUrl` and the Invoice events: paid, refunded, chargeback and canceled; (3) activate the URL and send a test.",
            "Corvo checks the `x-signature` header (HMAC-SHA256 of the raw body, key = `secretKey`) and the connection secret in the address, in constant time. Events Corvo does not handle get a success response and are ignored.",
            "Each paid invoice (`myeduzz.invoice_paid`) becomes one NFS-e, identified by `eduzz:<invoice id>`. It uses the amount paid (`data.paid`) and the buyer's CPF/CNPJ, e-mail, name and address.",
            "BRL only. A foreign buyer, or a document that is not a CPF/CNPJ, goes to complete data (`customer_tax_id_missing`). The CPF/CNPJ only arrives if the checkout asks for it.",
            "Invoice amount: always the amount paid (`data.paid`; if the notice comes without it, `data.price`). \"My share only\" is not available on Eduzz, because the paid sale notice does not report that amount.",
            "A full refund (`myeduzz.invoice_refunded`) and a canceled invoice (`myeduzz.invoice_canceled`) cancel the NFS-e only if the rule has automatic cancellation on; a partial refund is ignored. A chargeback (`myeduzz.invoice_chargeback`) only flags the sale, without cancelling, because the dispute can be won.",
            "Eduzz does not report the environment in the notice: the environment chosen on the connection applies. The notice fields still need to be confirmed with a real sale.",
          ],
        },
        { kind: "heading", level: 3, body: "Asaas" },
        {
          kind: "list",
          items: [
            "Credential: `access_token`, the Asaas API key (optional but recommended; under Integrations > API keys). Corvo uses the key only to look up the charge's customer (`GET /v3/customers/{id}`): name, tax ID, e-mail and address. Corvo generates the `webhookToken`, shown once when the connection is created. Copy and keep that token and the `webhookUrl`.",
            "Steps: (1) in Asaas, under Integrations > Webhooks, create a Charges webhook with the `webhookUrl`; (2) paste the `webhookToken` in \"Authentication token\"; (3) select the events `PAYMENT_RECEIVED`, `PAYMENT_CONFIRMED`, `PAYMENT_REFUNDED` and `PAYMENT_CHARGEBACK_REQUESTED`; (4) make a test charge in the sandbox (use a `test` connection, which calls `api-sandbox.asaas.com`).",
            "Asaas does not sign the notice: Corvo compares the `asaas-access-token` header with the `webhookToken` in constant time. The token Corvo generates has 32 characters, within what Asaas requires (32 to 255 characters, no spaces and no simple sequences).",
            "Keep Asaas's own invoice issuing turned off, or the invoice is issued twice.",
            "Each paid charge becomes one invoice, identified by `asaas:<charge id>`. `PAYMENT_CONFIRMED` (paid, balance not yet available) and `PAYMENT_RECEIVED` (balance available) are the same sale and never produce a duplicate invoice. Works with Pix, boleto, card and cash receipts (`PAYMENT_RECEIVED` with `billingType` `RECEIVED_IN_CASH`). The invoice amount is the charge `value`.",
            "The notice only carries the customer id. With the key, Corvo fetches name, tax ID, e-mail and address. Without the key, or if the customer has no CPF/CNPJ, the sale stays pending (`customer_tax_id_missing`) or is issued without a customer if the rule has `allowAnonymousCustomer`. Without an e-mail, the invoice is issued without sending.",
            "Installment sales: in Asaas each installment is a charge of its own, so one invoice is issued for each paid installment, for the installment amount. A sale in 12 installments produces 12 invoices, not one invoice for the total.",
            "Without the key, you enter the CPF/CNPJ once in Pending sales: Corvo remembers that Asaas customer (`cus_...`) and their next charges go out on their own, including the ones already waiting. This applies to rules without `allowAnonymousCustomer`. If a charge arrives with an e-mail different from the remembered one, the sale stops with `customer_memory_mismatch`.",
            "The service description on the invoice is the charge `description`; without it, the rule's or the company default applies. BRL only.",
            "Refund: `PAYMENT_REFUNDED` (full) links to the sale by the charge id and cancels the invoice only if the rule has automatic cancellation on; `PAYMENT_PARTIALLY_REFUNDED` is ignored. `PAYMENT_CHARGEBACK_REQUESTED` only flags the sale, without cancelling. An undone cash receipt (`PAYMENT_RECEIVED_IN_CASH_UNDONE`) is not handled: if the invoice was already issued, cancel it in Corvo; if the sale is still pending, ignore it. Other events are ignored.",
            "The notices were built from the examples in Asaas's documentation and still need to be confirmed with a real sale.",
          ],
        },
        { kind: "heading", level: 2, body: "Sales that need attention" },
        {
          kind: "text",
          body: "When a sale cannot become an invoice automatically, check its pending status and reason in the integration sales list in the Corvo dashboard.",
        },
        {
          kind: "table",
          head: ["blockReason", "What to do"],
          rows: [
            ["`customer_tax_id_missing`", "The platform did not send a full CPF/CNPJ. Complete the customer details on the sale (you can search a saved customer by name, CPF/CNPJ or e-mail and fill the form with one click) and issue from the dashboard. On platforms with subscriptions or a customer id, Corvo remembers the customer for the next charges."],
            ["`customer_memory_mismatch`", "The sale's e-mail differs from the e-mail of the customer Corvo remembered for that subscription or platform record. Check who paid and enter the CPF/CNPJ in the dashboard; the confirmed customer then applies to the next charges."],
            ["`no_rule` / `ambiguous_rule`", "Create or adjust the rules, then retry from the dashboard."],
            ["`invoice_rejected`", "Fiscal validation refused the request. The message names the field; fix it and retry from the dashboard."],
            ["`quota_exceeded`", "No credits or plan limit reached. After fixing it, retry from the dashboard."],
            ["`connection_inactive`", "The connection is paused or needs to be authorized again. Reactivate it and retry from the dashboard."],
            ["`company_not_ready`", "The company is not ready or the certificate is missing, expired or invalid. Fix the registration and retry from the dashboard."],
            ["`before_active_from`", "The payment happened before the connection start date. No invoice is issued."],
            ["`refunded` / `disputed`", "The payment was refunded or disputed before the invoice. No invoice is issued."],
            ["`refund_after_invoice`", "A refund or dispute arrived after the invoice and automatic cancellation is off. The invoice stays authorized. To cancel it, request cancellation from the invoice page; for future refunds, enable automatic cancellation in the integration settings (a dispute never cancels)."],
            ["`refunded_before_issue`", "The sale was refunded before the scheduled invoice went out. The invoice was cancelled without reaching the tax authority and returned to your quota; nothing to do."],
            ["`cancel_requested`", "Nothing to do: Corvo asked for the invoice to be cancelled (reason \"Cancelado por reembolso\"). Follow the result on the invoice page."],
            ["`cancel_failed`", "The cancellation could not be requested (for example, the invoice is in a state that does not allow it). Check the invoice and, if it can be cancelled, retry from the dashboard."],
          ],
        },
        {
          kind: "callout",
          tone: "warn",
          body: "By default a refund or dispute does not cancel the invoice. To cancel on a refund, enable automatic refund cancellation in the integration settings: Corvo asks for the cancellation with the reason \"Cancelado por reembolso\" (the invoice credit is not returned). A dispute never cancels. To cancel manually, request cancellation from the invoice page. A rule can issue the invoice 1 to 30 days after the payment (`issueAfterDays`): if the refund arrives before it goes out, the scheduled invoice is always cancelled, even with automatic cancellation off.",
        },
        {
          kind: "callout",
          tone: "accent",
          body: "The environment (`test` or `live`) is set on the connection. If the platform reports that an event belongs to another environment, Corvo drops it and issues no invoice.",
        },
        { kind: "heading", level: 2, body: "Using the API" },
        {
          kind: "text",
          body: "Everything the dashboard does for payment integrations is also available by API, with an API key (`X-API-Key`).",
        },
        {
          kind: "table",
          head: ["Method", "Route", "Description"],
          rows: [
            ["GET", "`/v1/integrations/providers`", "Available platforms and the credential fields of each"],
            ["POST", "`/v1/integrations/connections`", "Create a connection"],
            ["GET", "`/v1/integrations/connections`", "List connections"],
            ["GET", "`/v1/integrations/connections/:id`", "Get a connection"],
            ["POST", "`/v1/integrations/connections/:id/validate`", "Check the credentials and identify the account"],
            ["POST", "`/v1/integrations/connections/:id/activate`", "Start issuing automatically"],
            ["POST", "`/v1/integrations/connections/:id/pause`", "Stop issuing; events are still stored"],
            ["POST", "`/v1/integrations/connections/:id/disconnect`", "Disconnect for good"],
            ["GET", "`/v1/integrations/connections/:id/rules`", "Get the service rules"],
            ["PUT", "`/v1/integrations/connections/:id/credentials`", "Replace the credentials (for example after rotating a key)"],
            ["PUT", "`/v1/integrations/connections/:id/rules`", "Replace the service rules"],
            ["GET", "`/v1/integrations/connections/:id/events`", "Events received"],
            ["GET", "`/v1/integrations/connections/:id/operations`", "Sales and the invoice status of each"],
            ["PATCH", "`/v1/integrations/operations/:id/customer`", "Fill in the customer of a pending sale"],
            ["POST", "`/v1/integrations/operations/:id/retry`", "Try to issue again"],
            ["POST", "`/v1/integrations/inbound/:publicId`", "Address the payment platform calls (public, authenticated by the connector)"],
          ],
        },
        {
          kind: "callout",
          tone: "accent",
          body: "The management routes require `integrations.view` (read) or `integrations.manage` (create, activate, change rules). `full_access` API keys have both.",
        },
        {
          kind: "code",
          label: "1. Create the connection",
          language: "bash",
          code: `curl -X POST "$BASE_URL/v1/integrations/connections" \
  -H "X-API-Key: $CORVO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "provider": "woovi",
    "companyId": "<company id>",
    "environment": "test",
    "credentials": {},
    "activeFrom": "2026-11-01T00:00:00Z"
  }'`,
        },
        {
          kind: "code",
          label: "2. Set the service rule and activate",
          language: "bash",
          code: `curl -X PUT "$BASE_URL/v1/integrations/connections/$CONNECTION_ID/rules" \
  -H "X-API-Key: $CORVO_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "rules": [ { "service": { "code": "010101", "description": "Consulting" }, "sendEmail": true } ] }'

curl -X POST "$BASE_URL/v1/integrations/connections/$CONNECTION_ID/validate" -H "X-API-Key: $CORVO_API_KEY"
curl -X POST "$BASE_URL/v1/integrations/connections/$CONNECTION_ID/activate" -H "X-API-Key: $CORVO_API_KEY"`,
        },
        {
          kind: "text",
          body: "A rule without `externalProductId` applies to any product. To give a product a different service, send another rule with its `externalProductId`. Payments made before `activeFrom` are ignored.",
        },
        {
          kind: "text",
          body: "A sale that could not become an invoice shows up in `GET /v1/integrations/connections/:id/operations` with `fiscalStatus` and `blockReason` (see the table above). Fix it with `PATCH /v1/integrations/operations/:id/customer` or by adjusting the rules, then call `POST /v1/integrations/operations/:id/retry`. To cancel an invoice after a refund, use `POST /v1/invoices/:id/cancel`.",
        },
      ],
    },
    "mcp": {
      "title": "AI agents (MCP)",
      "description": "Connect Claude Code, Claude Desktop, Cursor, VS Code, Codex and Windsurf to Corvo with OAuth.",
      "blocks": [
        {
          "kind": "text",
          "body": "The Corvo MCP server lets AI agents (Claude Code, Cursor and other MCP clients) issue and query NFS-e on behalf of a user, without you writing an integration. The agent connects with OAuth: it opens the browser, you sign in to Corvo, pick the workspace and approve. No API key is copied."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Connect an agent"
        },
        {
          "kind": "text",
          "body": "Use the server URL below. It also appears in the dashboard under AI agents, with ready-to-copy commands."
        },
        {
          "kind": "code",
          "label": "Claude Code",
          "language": "bash",
          "code": "claude mcp add --transport http corvo https://api.corvo.tech/mcp"
        },
        {
          "kind": "code",
          "label": "Cursor (.cursor/mcp.json)",
          "language": "json",
          "code": "{\n  \"mcpServers\": {\n    \"corvo\": {\n      \"url\": \"https://api.corvo.tech/mcp\"\n    }\n  }\n}"
        },
        {
          "kind": "code",
          "label": "VS Code (.vscode/mcp.json)",
          "language": "json",
          "code": "{\n  \"servers\": {\n    \"corvo\": {\n      \"type\": \"http\",\n      \"url\": \"https://api.corvo.tech/mcp\"\n    }\n  }\n}"
        },
        {
          "kind": "code",
          "label": "Codex (~/.codex/config.toml)",
          "language": "text",
          "code": "[mcp_servers.corvo]\nurl = \"https://api.corvo.tech/mcp\""
        },
        {
          "kind": "code",
          "label": "Windsurf (mcp_config.json)",
          "language": "json",
          "code": "{\n  \"mcpServers\": {\n    \"corvo\": {\n      \"serverUrl\": \"https://api.corvo.tech/mcp\"\n    }\n  }\n}"
        },
        {
          "kind": "heading",
          "level": 3,
          "body": "Claude Desktop"
        },
        {
          "kind": "list",
          "items": [
            "Open Settings → Connectors.",
            "Click Add custom connector, enter a name (Corvo) and paste the server URL.",
            "Click Connect and approve access in the browser.",
            "URL: `https://api.corvo.tech/mcp`"
          ]
        },
        {
          "kind": "callout",
          "tone": "warn",
          "body": "Not yet verified with Corvo's OAuth: the VS Code, Codex, Windsurf and Claude Desktop formats follow each client's public documentation and the dashboard. If one does not connect, use the dashboard (AI agents) and tell us."
        },
        {
          "kind": "code",
          "label": "Test prompt",
          "language": "text",
          "code": "List my companies on Corvo and issue a test NFS-e of R$ 100."
        },
        {
          "kind": "list",
          "items": [
            "Add the server to the agent with the URL `https://api.corvo.tech/mcp`.",
            "The agent opens the browser on the Corvo approval screen. If you are not signed in, sign in first; you then return to the approval.",
            "Pick the workspace and click Allow (or Deny).",
            "Go back to the agent. It now has the Corvo tools."
          ]
        },
        {
          "kind": "callout",
          "tone": "warn",
          "body": "When you approve, you choose the connection environment: `test` (invoices with no fiscal value) or `live` (real invoices, using credits). Each connection stays in one environment; to switch, reconnect the agent. Start with test."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Permissions"
        },
        {
          "kind": "table",
          "head": [
            "Scope",
            "What it allows",
            "Roles that can grant it"
          ],
          "rows": [
            [
              "`nfse:read`",
              "Query, list and download the PDF of invoices",
              "admin, developer, billing, viewer"
            ],
            [
              "`nfse:write`",
              "Issue invoices",
              "admin, developer"
            ],
            [
              "`nfse:certificates` (optional, unchecked by default)",
              "Send the company's digital certificate",
              "admin"
            ],
            [
              "`billing:purchase` (optional, unchecked by default)",
              "Create credit charges (Pix or card). The payment is always made by you.",
              "admin, billing"
            ],
            [
              "`referral:read` (optional, only if the app asks)",
              "See the referral program: link, balance, referred people, commissions and payouts",
              "everyone"
            ],
            [
              "`referral:write` (optional, only if the app asks)",
              "Create the referral link and request Pix payouts",
              "admin, developer, billing"
            ],
            [
              "`workspace:read` (optional, only if the app asks)",
              "See the workspaces and this workspace's team",
              "everyone (the team for admins only)"
            ],
            [
              "`workspace:manage` (optional, only if the app asks)",
              "Create workspaces, rename this one and manage the team",
              "admin"
            ]
          ]
        },
        {
          "kind": "text",
          "body": "The two optional scopes appear as separate checkboxes on the approval screen and start unchecked. If you allow it, the agent can send the certificate. Corvo stores it encrypted and never returns the password. Older connections keep working; to use the new tools, connect the agent again and tick the box. On self-hosted installs (no billing), credit purchase is not offered."
        },
        {
          "kind": "text",
          "body": "A member can only approve scopes that their own role in the workspace allows. A workspace where your role does not cover the request appears disabled on the approval screen."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Tools"
        },
        {
          "kind": "table",
          "head": [
            "Tool",
            "Scope",
            "Main input",
            "Output"
          ],
          "rows": [
            [
              "`nfse_issue`",
              "`nfse:write`",
              "`company_tax_id` (CNPJ) or `company_id`, `amount` (or `services [{description, quantity, unit_price}]`), `customer? {tax_id, name?, email?, address? {street, number, complement?, district, city, city_code (IBGE, 7 digits), state, zip}}` (the full address is required with ISS withheld) or `customer {name, foreign {tax_id | no_tax_id_reason, country, postal_code, city, region, street, number, district}}` for a customer abroad (`tax_id` required when the customer is in Brazil), which also needs `foreign_trade {service_mode, relationship, currency, amount_in_currency, support_mechanism_provider, support_mechanism_taker, temporary_goods_movement, import_declaration_number?, export_registration_number?, invoice_number?, exchange_contract_number?, send_to_mdic?, result_country?}` (without it `422`, Sefin E0330; same in `nfse_issue_batch` and `nfse_calculate`), `description?`, `discount?`, `deduction?` (ISS base deduction declared by the issuer), `purchase_order?` (purchase order number, up to 60 characters), `notes?` (free text printed on the invoice), `competence_date?` (default: today), `emission_type?` (`IMMEDIATE`/`SCHEDULE`/`RECURRING`), `recurrence_frequency?` (`WEEKLY`/`BIWEEKLY`/`MONTHLY`, required with `RECURRING`), `recurrence_ends_on?`, `send_email?`, `service_code?`, `external_id?`, `idempotency_key?`",
              "`{ invoice_id, access_key, status }`; with `SCHEDULE` or `RECURRING`, `{ schedule_id, kind, frequency, status, next_run_on, ends_on }`"
            ],
            [
              "`schedule_list`",
              "`nfse:read`",
              "`status?`, `company_id?`, `limit?`, `offset?`",
              "`{ schedules [...], total, limit, offset }`"
            ],
            [
              "`schedule_get`",
              "`nfse:read`",
              "`schedule_id`",
              "the schedule"
            ],
            [
              "`schedule_runs`",
              "`nfse:read`",
              "`schedule_id`, `limit?`, `offset?`",
              "`{ runs [{ occurrence_on, ran_on, attempt, outcome, invoice_id?, error_code?, error_message? }], total }`"
            ],
            [
              "`schedule_update`",
              "`nfse:write`",
              "`schedule_id` and what changes: `amount?`, `description?`, `purchase_order?`, `notes?` (an empty text removes it), `customer?`, `send_email?`, `ends_on?` (or `null`), `frequency?`, `first_date?`",
              "the schedule; in live, first a preview with each changed field before and after and the next run"
            ],
            [
              "`schedule_pause`",
              "`nfse:write`",
              "`schedule_id`",
              "the schedule; direct, no confirmation"
            ],
            [
              "`schedule_resume`",
              "`nfse:write`",
              "`schedule_id`",
              "the schedule; in live, first a preview with customer, amount, frequency and next run"
            ],
            [
              "`schedule_cancel`",
              "`nfse:write`",
              "`schedule_id`",
              "the schedule; in live, needs a confirmation"
            ],
            [
              "`import_create`",
              "`nfse:write`",
              "`content` (CSV) or `content_base64` (.xlsx), `file_name?`, `company_id?`; up to 1 MB and 2,000 rows",
              "`{ id, status, duplicate_of }`; reading is asynchronous"
            ],
            [
              "`import_list`",
              "`nfse:read`",
              "`limit?` (1 to 20)",
              "`{ imports [...] }` with counters, newest first"
            ],
            [
              "`import_get`",
              "`nfse:read`",
              "`import_id`",
              "the import: `status`, `rows_expected`, `counters` (`valid_amount`, `awaiting_credits`...)"
            ],
            [
              "`import_rows`",
              "`nfse:read`",
              "`import_id`, `status?`, `cursor?`, `limit?` (up to 200)",
              "`{ rows [{ line, data, status, error_code, error_message, invoice_id }], next_cursor, has_more }`"
            ],
            [
              "`import_fix_row`",
              "`nfse:write`",
              "`import_id`, `line`, `item`",
              "the row, checked again (`valid`, or `invalid` with the reason)"
            ],
            [
              "`import_emit`",
              "`nfse:write`",
              "`import_id`",
              "the import, `emitting`; call again after topping up credits to send only the `awaiting_credits` rows"
            ],
            [
              "`import_discard`",
              "`nfse:write`",
              "`import_id`",
              "`{ import_id, discarded: true }`"
            ],
            [
              "`company_list`",
              "`nfse:read`",
              "`tax_id?` (CNPJ), `limit?`, `cursor?`",
              "`{ companies [{ id, legal_name, tax_id, status, tax_regime, setup_gaps, ready_to_issue }], next_cursor }`"
            ],
            [
              "`nfse_issue_batch`",
              "`nfse:write`",
              "`invoices` (1 to 50 items, each with the same fields as `nfse_issue`, including `company_tax_id` or `company_id` and `idempotency_key`)",
              "`{ total, accepted, rejected, results [{ index, status, replayed?, invoice_id?, access_key?, invoice_status?, error? }] }`; invalid items are rejected in place and the valid ones are saved together"
            ],
            ["`company_get`", "`nfse:read`", "`tax_id` (CNPJ)", "`{ company }` or `{ company: null }`"],
            ["`company_create`", "`nfse:write`", "`legal_name`, `tax_id`, `tax_regime`, `municipality_code`, `simples_rate` (required for Simples Nacional), `simples_iss_rate?` and optional fiscal data", "`{ id, legal_name, tax_id, status }`; certificates remain API-only"],
            ["`nfse_calculate`", "`nfse:read`", "`company_tax_id` or `company_id`, `amount`, optional `discount`, `deduction` and fiscal data", "Calculation result; no issue, credit reservation or DPS"],
            ["`billing_usage`", "`nfse:read`", "No parameters", "`QuotaStatus` with `canEmit`, allowance and usage"],
            ["`invoices_overview`", "`nfse:read`", "`period?` (`7d` default or `30d`)", "`{ period, from, to, counts { authorized, rejected, processing }, dailyActivity, recentInvoices }`"],
            ["`credits_balance`", "`nfse:read`", "`include_history?`, `limit?` (1 to 100), `cursor?`", "`{ balance, plan_remaining, avulso_balance, hard_limit, unlimited, services, products, pack_remaining }` plus `history` and `next_cursor` when requested"],
            ["`nfse_get`", "`nfse:read`", "`invoice_id` (internal UUID) or `external_id` (your own reference, any type)", "`{ invoice, events }` with the status timeline; with an `external_id` that more than one invoice has: `{ ambiguous: true, matches }`"],
            ["`company_fiscal_status`", "`nfse:read`", "`company_id` or `tax_id`", "`{ company, fiscal_profile, service_tax_profiles, certificates (status and expiry only), dps_sequence }`"],
            ["`cnpj_lookup`", "`nfse:read`", "`cnpj`", "`{ profile }` from the public registry: names, address, `municipalityCode`, `simples`, `mei`, `active`"],
            [
              "`nfse_cancel`",
              "`nfse:write`",
              "`invoice_id`, `reason` (`issue_error`, `service_not_provided` or `other`), `description?` (15–255 characters, required for an authorized NFS-e or one being issued)",
              "`{ invoice_id, status, cancelled_at }` (`cancelled`, `cancelling`, or `processing` with the request recorded)"
            ],
            [
              "`nfse_substitute`",
              "`nfse:write`",
              "`invoice_id`, `description` (15–255 characters), `service_description?`, `purchase_order?`, `notes?` (an empty text removes it)",
              "`{ invoice_id, status, substitutes_invoice_id }` (the substitute, in `queued`). Customer, competence date and amount do not change"
            ],
            [
              "`customer_list`",
              "`nfse:read`",
              "`search?` (part of the name or start of the document), `limit?` (1 to 100, default 20), `offset?`",
              "`{ customers: [{ customer_id, tax_id, foreign?, name, email, last_used_at }], total, limit, offset }` (`tax_id` is `null` and `foreign` is set for a customer abroad)"
            ],
            [
              "`customer_update`",
              "`nfse:write`",
              "`tax_id` (or `customer_id` for a customer abroad) and what changes: `name?`, `email?`, `address?` (`street`, `number`, `complement?`, `district`, `zip`, `city_code`, `city`, `state`), `ind_ie_dest?`, `state_registration?` (`null` removes each)",
              "`{ customer_id, tax_id, foreign?, name, email, address, ind_ie_dest, state_registration, last_used_at }`"
            ],
            [
              "`customer_delete`",
              "`nfse:write`",
              "`tax_id` (or `customer_id` for a customer abroad)",
              "`{ tax_id, deleted: true }` (`{ customer_id, deleted: true }` for a customer abroad)"
            ],
            [
              "`nfse_query`",
              "`nfse:read`",
              "`access_key`",
              "`{ access_key, status, nfse_number, authorized_at, last_error }`"
            ],
            [
              "`nfse_list`",
              "`nfse:read`",
              "`status?`, `external_id?` (exact), `limit?`, `cursor?`",
              "`{ invoices, next_cursor }`"
            ],
            [
              "`nfse_repeat`",
              "`nfse:write`",
              "`invoice_id` or `access_key` of the note to copy; optional `amount`, `description`, `competence_date`",
              "`{ invoice_id, access_key, status, copied_from_invoice_id }`. Same customer, service and amount; uses a credit"
            ],
            [
              "`nfse_email_resend`",
              "`nfse:write`",
              "`invoice_id`, `email?` (another destination)",
              "`{ invoice_id, email_id, status }` (authorized invoice only); in live, an address other than the one on the note needs a confirmation first"
            ],
            [
              "`nfse_review`",
              "`nfse:write`",
              "`invoice_id`, `action` (`retry` or `discard`)",
              "`{ invoice_id, action, outcome, status, invoice }`. Only for notes in `manual_review`. `retry` re-checks the portal with the same DPS and never issues a second note; `discard` rejects only if the portal confirms it was never registered (the number is skipped); in live, `retry` and `discard` need a confirmation first"
            ],
            [
              "`company_update`",
              "`nfse:write`",
              "`company_id` and what changes: `trade_name?`, `municipality_code?`, `default_service_code?` (`null` removes it), `address?`. Never CNPJ, regime, certificate or deletion",
              "`{ id, trade_name, municipality_code, default_service_code, address }`"
            ],
            [
              "`accountant_package_send`",
              "`nfse:write`",
              "`company_id` or `tax_id`, `month?` (`YYYY-MM`, default previous month), `confirm`",
              "First a preview `{ month, recipient, note_count, confirmation_token }`; with `confirm: true` and the token, sends and returns `{ sent, status }`"
            ],
            [
              "`nfe_marketplace_list`",
              "`nfse:read`",
              "`company_id`",
              "`{ id, name, cnpj, store_id, created_at }[]` (use `cnpj` and `store_id` in `intermediary {cnpj, id}`)"
            ],
            [
              "`roadmap_list`",
              "`nfse:read`",
              "—",
              "`{ items: [{ id, status, title, description, title_en?, description_en?, likes, liked_by_me, launched_at }], my_suggestions }`. Only on Corvo Cloud"
            ],
            [
              "`roadmap_suggest`",
              "`nfse:write`",
              "`title` (3–80), `description` (10–1000)",
              "`{ id, title, status: \"pending\", created_at }`; stays in review until the Corvo team approves it. Only on Corvo Cloud"
            ],
            [
              "`roadmap_like`",
              "`nfse:write`",
              "`item_id`, `liked?` (default `true`; `false` removes the like)",
              "`{ likes, liked_by_me }`. Only on Corvo Cloud"
            ],
            [
              "`service_favorite_list`",
              "`nfse:read`",
              "`company_id`, `kind?` (`service` or `product`), `code?` (products only)",
              "`{ favorites }`"
            ],
            [
              "`service_favorite_create`",
              "`nfse:write`",
              "`company_id`, `label`, `description`, `service_code`, `amount_cents?`, `municipality_code?`; with `kind: \"product\"`: `description`, `ncm?`, `unit_price?`, `code?`, `gtin?`, `cest?`, `cfop?`, `cfop_interstate?`, `unit?`, `csosn?`, `origin?`",
              "The saved favorite (up to 50 services and 5,000 products per company; the same product description updates it)"
            ],
            [
              "`service_favorite_update`",
              "`nfse:write`",
              "`company_id`, `favorite_id` and only what changes; `null` clears an optional field",
              "The updated favorite"
            ],
            [
              "`service_favorite_create_batch`",
              "`nfse:write`",
              "`company_id`, `items` (up to 200 products: `description`, `ncm?`, `unit_price?`, `code?`, `gtin?`, `cest?`, `cfop?`, `cfop_interstate?`, `unit?`, `csosn?`, `origin?`)",
              "`{ results, created, updated, errors }`; a saved product is found by code or description, and a field left out keeps its value"
            ],
            [
              "`service_favorite_delete`",
              "`nfse:write`",
              "`company_id`, `favorite_id`",
              "`{ favorite_id, deleted: true }`"
            ],
            [
              "`service_profile_list`",
              "`nfse:read`",
              "`company_id`, `date?`",
              "`{ profiles }` effective on the date, with `cst`, `class_code` and `operation_indicator`"
            ],
            [
              "`service_profile_create`",
              "`nfse:write`",
              "`company_id`, `name`, `service_code`, `effective_from`, `nbs_code?`, `cst?`, `class_code?`, `operation_indicator?`, ISS and withholding fields",
              "The saved profile; `cst`, `class_code` and `operation_indicator` go together or all empty, otherwise 422 naming the missing field"
            ],
            [
              "`service_profile_update`",
              "`nfse:write`",
              "`company_id`, `profile_id` and the fields that change",
              "The saved profile (same rule for the three codes)"
            ],
            ["`mei_limit_get`", "`nfse:read`", "`company_id` or `tax_id`, `year?`", "The yearly MEI limit (R$ 81,000): `limit`, `revenue { total, corvo, portal, manual }`, `remaining`, `percentUsed`, `status`; `{ applicable: false }` for a company that is not MEI"],
            ["`mei_limit_set_manual_revenue`", "`nfse:write`", "`company_id` or `tax_id`, `year`, `amount` (reais billed outside Corvo)", "Replaces the value typed for that year (0 clears it) and returns the updated limit"],
            ["`company_numbering_check`", "`nfse:read`", "`company_id` or `tax_id`", "Asks the government whether the next DPS numbers were already used; read-only, changes nothing"],
            ["`webhook_deliveries_list`", "`nfse:read`", "`invoice_id?`, `event_type?`, `status?`, `hours?` (default 24, up to 30 days), `limit?`, `cursor?`", "`{ deliveries, next_cursor }`"],
            ["`webhook_delivery_retry`", "`nfse:write`", "`delivery_id`", "`{ delivery_id, retried: true }`; a delivery older than 30 days answers `WEBHOOK_DELIVERY_CONTENT_ERASED`"],
            [
              "`nfse_download_pdf`",
              "`nfse:read`",
              "`access_key` (authorized invoice), `inline?` (`true` returns base64)",
              "`{ access_key, download_url, expires_at, file_name, mime_type }` (signed link, valid for one hour, preferred); with `inline: true`, `{ access_key, pdf_base64 }`"
            ],
            [
              "`nfse_get_download_url`",
              "`nfse:read`",
              "`access_key`, `format` (`pdf` or `xml`; authorized invoice)",
              "`{ download_url, expires_at, file_name, mime_type }` (signed URL, valid for one hour)"
            ],
            [
              "`nfse_get_package_url`",
              "`nfse:read`",
              "`tax_id` (company CNPJ), `month` (`YYYY-MM`, by competence)",
              "`{ month, note_count, download_url, expires_at, mime_type }` (ZIP with XML, PDF and `resumo.csv`; link valid for 7 days, opens without sign-in)"
            ],
            [
              "`certificate_upload`",
              "`nfse:certificates`",
              "`tax_id` (company CNPJ), `pfx_base64` (.pfx/.p12 file in base64, up to 50 KB), `password`",
              "Public data only: CNPJ, holder, expiry and whether it replaced another certificate. The password is never returned; in live, replacing the certificate the company already has needs a confirmation first"
            ],
            [
              "`credits_purchase`",
              "`billing:purchase`",
              "`units` (number of credits, minimum 3), `method` (`pix` or `card`)",
              "Pix: `payment_id`, amount, expiry, copy-and-paste code, QR Code image and payment link. Card: `checkout_url`, amount and `session_id`"
            ],
            [
              "`payment_status`",
              "`billing:purchase`",
              "`payment_id` or `session_id`",
              "`pending`, `paid` (with the new credit balance) or `expired`/`cancelled`"
            ]
          ]
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Referrals, workspaces and team"
        },
        {
          "kind": "text",
          "body": "The `referral:*` and `workspace:*` permissions are about money and people: they only show on the approval screen when the app asks for them, start unchecked and are never granted by default. Existing connections do not get them, and refreshing a token never widens permissions. Every call checks the current role again. What they do is real, also in a test connection."
        },
        {
          "kind": "table",
          "head": [
            "Tool",
            "Scope",
            "Main input",
            "What it does"
          ],
          "rows": [
            [
              "`workspace_list`",
              "`workspace:read`",
              "none",
              "Name and role in each workspace, and which one the connection is in"
            ],
            [
              "`team_list`",
              "`workspace:read` (admin)",
              "`limit?`, `cursor?`",
              "Members and pending invitations"
            ],
            [
              "`workspace_create`",
              "`workspace:manage`",
              "`name`",
              "Creates a workspace; the connection stays where it is (connect again to use the new one). Up to 20 an hour"
            ],
            [
              "`workspace_rename`",
              "`workspace:manage`",
              "`name`",
              "Renames the workspace of the connection"
            ],
            [
              "`team_invite`",
              "`workspace:manage`",
              "`email`, `name`, `role`",
              "Sends an invitation"
            ],
            [
              "`team_member_role_update`",
              "`workspace:manage`",
              "`member_id`, `role`",
              "Changes a role; not the owner's, nor your own"
            ],
            [
              "`team_member_remove`",
              "`workspace:manage`",
              "`member_id`",
              "Removes a member; the owner cannot be removed"
            ],
            [
              "`team_invitation_cancel`",
              "`workspace:manage`",
              "`invitation_id`",
              "Cancels a pending invitation"
            ],
            [
              "`referral_summary`",
              "`referral:read`",
              "none",
              "Link (when it exists), balance, amounts still waiting and rules"
            ],
            [
              "`referral_list`",
              "`referral:read`",
              "none",
              "Referred people, commissions and payouts, masked"
            ],
            [
              "`referral_link_create`",
              "`referral:write`",
              "`terms_version`",
              "Creates the link after you accept the terms; the agent never accepts for you"
            ],
            [
              "`referral_payout_code`",
              "`referral:write`",
              "`pix_key`",
              "E-mails you the code; the agent never receives it"
            ],
            [
              "`referral_payout_request`",
              "`referral:write`",
              "`pix_key?`, `challenge_id`, `code`",
              "Requests a payout of the available balance"
            ]
          ]
        },
        {
          "kind": "text",
          "body": "Tools that change something, except `referral_payout_code`, first return a preview and only run with `confirm: true` and the `confirmation_token`. The referral ones only exist while the referral program is on."
        },
        {
          "kind": "text",
          "body": "The simplest call is `company_tax_id` plus `amount`: the customer is optional (omit it for an invoice without tomador; if you send one, `tax_id` is required), the competence date defaults to today, the service code comes from the company or falls back to `100901` (LC 116 item 10.09) and the description from the service code. Use `company_get` for one CNPJ and `billing_usage` before issuing. The A1 certificate can be sent over MCP only if you tick the `nfse:certificates` permission; without it, upload through the dashboard or the API. Tool failures come back as a result with `isError: true` and the message as text, so the agent can read and fix them."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Preview and confirm for big actions"
        },
        {
          "kind": "text",
          "body": "Some actions are big or cannot be undone, so they take two calls. **In every environment:** `import_emit`, `nfse_issue_batch`, `nfse_cancel` (also for `type` `nfe` and `nfce`), `nfse_substitute`, `nfe_inutilize`, `customer_delete`, `certificate_replace`, `company_create_batch`, `workspace_settings_update`, `accountant_package_send` and `credits_purchase`. **Only in a live connection** (a test connection runs them directly): `nfse_issue` (NFS-e, NF-e, NFC-e, scheduled and recurring), `nfse_repeat`, `nfe_repeat`, `nfe_correct`, `nfse_review` (`retry` and `discard`), `schedule_update`, `schedule_resume` and `schedule_cancel`; `certificate_upload` when it replaces the certificate of a company; and `nfse_email_resend` to an address other than the one on the note. `schedule_pause`, a first certificate and a resend to the same e-mail are direct. The first call changes nothing and answers `{ status: \"preview\", done: false, message, preview, confirmation_token, confirmation_expires_in_seconds }`: what would happen (company, customer with e-mail and address, amount, service or items, notes, retentions, date, whether an e-mail is sent). An emission preview runs the validations without issuing and without reserving a credit or a number. The agent shows it to you and, after you agree, calls again with **exactly the same arguments** plus `confirm: true` and that `confirmation_token`."
        },
        {
          "kind": "list",
          "items": [
            "The token works once, for 10 minutes, and only for the same connection, workspace, environment, tool and arguments. Otherwise nothing runs and you get a new preview.",
            "The confirmation applies to what the preview showed. If something changed meanwhile (a line of an import, a company default, the competence day), nothing runs and a new preview comes back with the reason.",
            "Repeating a confirmation that already ran returns the result of the first call, marked `confirmation_replayed: true`.",
            "In a live connection, an emission sent without `idempotency_key` gets one derived from the token, so one confirmation never issues twice. A key you send still wins.",
            "If a confirmed call did not answer, repeat it as it was. An `in_progress` or `result_unknown` answer carries no new token: check `nfse_list` or `nfse_get` before asking for another preview. If the call was refused before doing anything, a new preview comes back."
          ]
        },
        {
          "kind": "callout",
          "tone": "warn",
          "body": "Breaking change: confirmation now applies to the preview shown, and live emissions take two calls instead of one. Agents and scripts must read `confirmation_token` from the preview and send it back."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Session and errors"
        },
        {
          "kind": "list",
          "items": [
            "Each refresh token is exchanged once; keep the new one. Sending the previous one again within 30 seconds (parallel requests of the same client) returns the same new token. Sending it later revokes the whole connection, and you connect again.",
            "A connection ends after 90 days without use, and at most 180 days after you authorized it.",
            "An expected refusal (validation, permission, business rule) comes back as readable text. An unexpected failure comes back as a generic message with a correlation id to give to support."
          ]
        },
        {
          "kind": "text",
          "body": "Every tool also sends the MCP annotations in `tools/list` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`): the reading tools are marked read only, the ones that issue, cancel, delete, send or pay are marked destructive, so the client can ask you before running them."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "NF-e (products)"
        },
        {
          "kind": "text",
          "body": "For every account (test has no fiscal value; live issues for real and reserves one credit per accepted note, and answers `NFE_PRODUCTION_DISABLED` where production is switched off), the tools `nfse_issue`, `nfse_list`, `nfse_get`, `nfse_cancel`, `nfse_review`, `nfse_get_download_url` and `nfse_download_pdf` take `type`: `nfse` (default, nothing changes), `nfe` or `nfce` (sale to the consumer). In `nfse_list`, `type: \"all\"` lists NFS-e, NF-e and NFC-e together. With `type: \"nfce\"` the NFC-e body goes in the `nfe` object of `nfse_issue` (no `natOp`, the consumer CPF is optional); the NFC-e has no correction letter and can only be cancelled within 30 minutes. With `type: \"nfe\"` use `invoice_id` (not the access key). `nfse_issue` with `nfe` needs `company_id`, the `nfe` object (the same body as `POST /v1/invoices`, without `companyId`) and `idempotency_key` (in a live connection it can be left out: it is derived from the confirmation); `nfse_cancel` uses only `description` as the justification. `nfse_calculate` with `type: \"nfe\"` or `\"nfce\"` shows the Simples credit (CSOSN 101) and the approximate value of the taxes before issuing, and issuing fills them in on its own. The agent still informs CFOP, NCM and CSOSN of each item."
        },
        {
          "kind": "list",
          "items": [
            "`nfe_validate` (`nfse:write`): dry-run, returns the problems field by field and never the XML. Takes `type` (`nfe` or `nfce`). Run it before issuing.",
            "`nfe_repeat` (`nfse:write`): issues a new NF-e or NFC-e copying a previous one (`invoice_id`, `type`, `idempotency_key` — optional in a live connection —, optional `additional_info`). The number, key and date are new; a note that is not a normal sale answers `NFE_REPEAT_NOT_NORMAL`. `nfse_email_resend` also takes `type` to send an NF-e or NFC-e e-mail again.",
            "`nfe_settings_get` (`nfse:read`) and `nfe_settings_update` (`nfse:write`): IE, CRT, series and defaults of the company, and what is missing to issue; with `check_sefaz: true` it also asks the SEFAZ whether the IE is enabled (`readiness`).",
            "`nfe_correct` (`nfse:write`): correction letter for an authorized NF-e (on a NFC-e it answers `INVOICE_OPERATION_NOT_SUPPORTED`).",
            "`nfe_number_gaps` (`nfse:read`) and `nfe_inutilize` (`nfse:write`): skipped numbers and the inutilization of a range, with `model` 55 (NF-e, default) or 65 (NFC-e); it previews first and needs the confirmation. `nfe_settings_update` also sets `nfce_default_series`, the NFC-e series, and `default_csosn` (102, 101, 400 or 500; 101 needs `p_cred_sn`, the credit rate).",
            "These show in the tool list for every account; cancelling, correcting and inutilizing need a role with `nfe.documents.manage`, issuing and validating `nfe.documents.issue`."
          ]
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "From sign-up to the first invoice, through the agent"
        },
        {
          "kind": "code",
          "label": "Agent flow",
          "language": "text",
          "code": "(OAuth login)\ncnpj_lookup(cnpj)                         → Receita data\ncompany_create(...)                       → company\ncertificate_upload(cnpj, pfx, password)   → certificate OK\ncompany_fiscal_status(cnpj)               → ready to issue\nnfse_issue(...)                           → invoice (live: preview, then confirm)\ncredits_balance()                         → balance\ncredits_purchase(units, \"pix\"|\"card\")     → QR Code / card link\npayment_status(id)                        → paid → keep issuing"
        },
        {
          "kind": "list",
          "items": [
            "The certificate password stays in the agent's vault. Corvo stores it encrypted and never returns the password or the file.",
            "The certificate is validated like on the website: one active per company and environment, and the new one replaces the previous (the answer tells you).",
            "The payment is always made by you, by card or Pix. The agent only shows the QR Code or the link, then checks `payment_status` until it is confirmed.",
            "Before charging, the agent should confirm the amount and the number of credits with you. When credits run out, `nfse_issue` suggests `credits_purchase`."
          ]
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Audit: who did what"
        },
        {
          "kind": "text",
          "body": "In Settings → Audit (admin role only), Corvo lists the actions that change something in the account, whether they come from the website, the API or an agent: companies, certificates, invoices, charges, access and sends to the accountant. Each row shows when, who (a person, an agent with the person who authorized it, an API key or System), the action and the item. Lookups and lists are not recorded. Passwords and certificates are never stored. Events are kept for 1 year."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "See usage and revoke"
        },
        {
          "kind": "list",
          "items": [
            "In the dashboard, open AI agents → Connected apps: you see each agent, the workspace, the permissions, the last use and how many calls and invoices it made.",
            "Click Revoke to cut access immediately. The agent has to be approved again to come back.",
            "Workspace admins see and can revoke every member's connections; other members see only their own.",
            "Reconnecting the same agent reuses the connection and revokes the previous session."
          ]
        }
      ]
    },
    "llms": {
      "title": "Build with AI (llms.txt)",
      "description": "Give llms.txt to your coding agent and let it implement the Corvo integration.",
      "blocks": [
        {
          "kind": "text",
          "body": "Corvo publishes its documentation in a format built for AI coding agents. Give the address to your agent (Claude Code, Cursor, Codex, Copilot and others) and it reads the API and writes the integration in your project, following the same rules as this documentation."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "What to give the agent"
        },
        {
          "kind": "table",
          "head": [
            "File",
            "Address",
            "Use"
          ],
          "rows": [
            [
              "`llms.txt`",
              "`https://www.corvo.tech/llms.txt`",
              "Short index with the key facts and a link to every documentation page. The agent opens only what it needs."
            ],
            [
              "`llms-full.txt`",
              "`https://www.corvo.tech/llms-full.txt`",
              "The whole documentation in one Markdown file (English): endpoints, fields, examples and errors. Best when the agent should implement everything in one pass."
            ]
          ]
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Ready-to-use prompt"
        },
        {
          "kind": "text",
          "body": "Copy it, fill in the part in brackets and paste it into your agent. It points to `llms-full.txt` and sets the rules that matter: test environment, key outside the code, idempotency and asynchronous issuance."
        },
        {
          "kind": "code",
          "label": "Prompt",
          "language": "text",
          "code": "Read https://www.corvo.tech/llms-full.txt (the Corvo NFS-e API documentation) and integrate invoice issuance into this project.\n\nMy stack and where invoices are created: [describe your language/framework and the place in the code where an order or sale becomes an invoice].\n\nFollow these rules:\n- Use the test environment. Read the key from the CORVO_API_KEY environment variable (it starts with corvo_test_). Never write a key in code, in tests or in commits.\n- Register the company once with POST /v1/companies (taxId, taxRegime, municipalityCode) and keep its id.\n- Before issuing, call POST /v1/invoices/calculate and show the taxes when it makes sense.\n- Issue with POST /v1/invoices and send an Idempotency-Key built from my own order id, so a retry never creates a second invoice.\n- Issuance is asynchronous: save the invoice id, and update the status from the nfse.invoice.authorized and nfse.invoice.rejected webhooks (verify the signature) or by polling GET /v1/invoices/:id.\n- Handle the documented errors (validation, 409, 429 with Retry-After) and never log customer documents.\n- Write tests with mocked HTTP. Do not call the live environment.\n\nWhen you finish, list the files you changed and what I still need to configure (webhook URL, environment variables)."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "In each tool"
        },
        {
          "kind": "list",
          "items": [
            "Claude Code, Codex and other terminal agents: paste the prompt. They fetch the address themselves.",
            "Cursor: add `https://www.corvo.tech/llms-full.txt` as a documentation source (Settings → Indexing & Docs), then mention it in the chat, or paste the prompt.",
            "VS Code, Windsurf and chat apps: paste the prompt; if the tool cannot open addresses, download `llms-full.txt` and attach the file to the conversation."
          ]
        },
        {
          "kind": "callout",
          "tone": "warn",
          "body": "Never paste a `live` key into a prompt or a chat. Keep `corvo_test_...` in an environment variable, review the generated code before going live (company data, service code and tax regime are yours to confirm) and only then switch the key."
        },
        {
          "kind": "heading",
          "level": 2,
          "body": "Write the code, or operate directly"
        },
        {
          "kind": "text",
          "body": "This page is for an agent that writes the integration into your repository. If you want the agent to issue and query invoices itself, in a conversation, connect it to the MCP server instead: see AI agents (MCP). Both can be used together."
        }
      ]
    },
  },
};

// The retired credit-purchase reference is intentionally not published.
const { credits: _retiredCreditsEn, ...enPages } = enWithRetiredCredits.pages;
export const en: DocsTree = {
  ...enWithRetiredCredits,
  pages: enPages as DocsTree["pages"],
};
