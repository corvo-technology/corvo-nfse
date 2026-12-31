# Public API changelog

What changed in the public API since **2026-10-26** (version `0.2.0` of the SDKs), so each SDK repository knows what to update. The contract itself is [openapi.json](./openapi.json); the route list is in [README.md](./README.md).

Built from `git log --since=2026-10-26` and the diff of the controllers and DTOs against commit `0543600` (the last one of 2026-10-26).

## 0.9.0 (2026-12-31)

Contract `0.9.0` completes the product registry and collects what reached `main` after 0.8.0 in the integration operations. No field was removed or renamed.

- **New operations:** `serviceFavorites_update` (`PATCH /companies/{companyId}/service-favorites/{favoriteId}`, a partial change; `null` clears an optional field) and `serviceFavorites_createProductBatch` (`POST /companies/{companyId}/service-favorites/products/batch`, up to 200 products, one answer per item), with the new schema `ProductBatchResult`.
- **Products:** new optional `cfopInterstate` (starts with 6), the CFOP for a buyer in another state; `ServiceFavorite` answers it. Leaving it out of `serviceFavorites_create` keeps the saved value.
- **`serviceFavorites_list`:** new optional query `code` (products only, exact, any case) and `limit` / `cursor`. Without `limit` and `cursor` the answer is the whole list, as before; with them it carries `pagination`.
- **A product needs only its name:** `ncm` and `unitPrice` became optional and accept `null` in `serviceFavorites_create` (`kind: "product"`), `serviceFavorites_update` (`null` clears) and `serviceFavorites_createProductBatch`; when sent, the format is checked as before. Left out, the saved value is kept. The schema `ServiceFavorite` did not change (both were already nullable), but a product may now answer `null` in them: SDK code that assumed a value for a product must handle it.
- **Product code is unique:** creating or changing a product to a code another product of the company has answers `409 ERROR_PRODUCT_CODE_TAKEN`. Codes repeated before this version stay, and saving such a product without changing its code still works.
- **Limit:** up to 5000 products per company (was 500).
- **New error codes:** `ERROR_PRODUCT_CODE_TAKEN` and `ERROR_PRODUCT_DESCRIPTION_TAKEN` (409); inside a batch item also `ERROR_PRODUCT_CODE_AMBIGUOUS` and `ERROR_PRODUCT_DUPLICATED_IN_BATCH`.
- **Behaviour:** a wrong `kind` in `serviceFavorites_list` still answers `400 ERROR_VALIDATION`, now with `details`. Unknown query parameters are still ignored.
- **Behaviour:** `serviceFavorites_create` with `kind: "product"` and the description of a saved product now updates only what was sent: a field left out keeps the saved value (before, it was erased, and `unit` went back to `UN`) and `null` still clears it.

- **Rules:** optional `issueAfterDays` (integer, 0 to 30, default 0) on `PUT /integrations/connections/{id}/rules`, returned by the rules answers. Above the scheduling horizon of the installation the API answers `422 INTEGRATION_ISSUE_DELAY_TOO_LONG`.
- **Sales:** operations gain `invoiceScheduledFor` and `invoiceNotIssued`, and `blockReason` may now be `refunded_before_issue`.
- **Behaviour:** the default of `OUTBOX_SCHEDULE_MAX_DAYS` goes from 15 to 30, so `competenceDate` may be at most 30 days ahead (31 for `RECURRING`).

Product invoice (NF-e) from the sales integrations, also in `0.9.0`. Only additions, and only where `INTEGRATIONS_NFE_ENABLED` is on:

- **New operations:** `integrationConnections_updateSettings` (`PATCH /integrations/connections/{id}`), `integrationConnections_listProducts` and `integrationConnections_linkProducts` (`GET` and `PUT /integrations/connections/{id}/products`).
- **New optional fields:** `noteTypes` on `IntegrationProvider`; `noteType` on the connection creation, and `noteType` and `marketplaceId` on `IntegrationConnection`; `noteType` and `items` on the sales that issue a product invoice, plus `product` on their detail; `product` on `integrationOperations_resolve`.
- **`blockReason`** may now be `recipient_name_missing`, `recipient_ie_missing`, `recipient_address_missing`, `product_link_missing`, `product_data_missing`, `amount_mismatch`, `ready_to_issue` or `product_invoice_disabled`.
- **New error codes:** `INTEGRATION_NFE_DISABLED`, `INTEGRATION_NOTE_TYPE_UNSUPPORTED`, `INTEGRATION_NFE_SCHEDULE_UNSUPPORTED`, `INTEGRATION_MARKETPLACE_UNKNOWN`, `INTEGRATION_PRODUCT_UNKNOWN` (422) and `OPERATION_NOT_PRODUCT_INVOICE` (400).
- **NF-e payments:** optional `description` (`xPag`), only with `tPag` `99`.
- **NF-e freight mode:** optional `modFrete` (0, 1, 2, 3, 4 or 9) on the NF-e request and on the NF-e answers. **Behaviour:** left out, an NF-e whose items charge `freight` now goes with `0` instead of `9`. The NFC-e is unchanged.

## 0.8.0 (2026-12-27)

Contract `0.8.0` splits the plan quota in two: **service invoices (NFS-e)** and **NF-e + NFC-e**. Every change is additive: no field was removed, renamed or became nullable, and no operation was added.

- **The older fields now speak about service invoices:** `balance`, `planRemaining`, `hardLimit` (`CreditBalance`); `canEmit`, `reason`, `creditsRemaining`, `creditsUsed`, `creditsReserved`, `monthlyAllowance` (`QuotaStatus`); `hard_limit`, `credits_*`, `monthly_allowance` (`BillingPlan`); `included`, `used`, `remaining` (`WorkspaceUsageReport`). An NF-e or NFC-e no longer lowers them.
- **Unlimited plan (Escala):** those numeric fields, `PlanPrice.monthlyAllowance` and `Plan.monthlyCreditAllowance` show `999999`, and `canEmit` stays `true`.
- **New fields:** `unlimited`, `services`, `products` (new schemas `NoteQuota` and `ProductNoteQuota`, the latter with `canEmit` for NF-e/NFC-e) and `packRemaining` on `CreditBalance`, `QuotaStatus` and `WorkspaceUsageReport`; `services`, `products`, `pack_remaining`, `notes_emitted`, `unlimited` on `BillingPlan.usage`; `product_note_allowance` and `unlimited_notes` on `BillingPlan.plan`; `productNoteAllowance` and `unlimited` on `PlanPrice`; `productNoteAllowance` and `unlimitedNotes` on `Plan`. In `included` and `remaining` of a `NoteQuota`, and in `productNoteAllowance` of `PlanPrice`, `null` means no limit.
- **`GET /plans/recommend`:** optional query `products` (NF-e and NFC-e per month); the answer echoes it. `notes` keeps meaning service invoices and may now be `0` when `products` is not.
- **Errors:** the codes did not change. The message of a quota refusal now says which type ran out.
- **Behaviour:** one single note (avulsa) pays 1 NFS-e or 10 NF-e/NFC-e (a pack that never expires).

## 0.7.0 (2026-12-25)

Contract `0.7.0` adds **workspaces** to the public API: one for each company or client of your system, all using your plan. Every change is additive: nothing from 0.6.0 was removed or renamed, and a request without the new header behaves as before. Treat `code` and enum values as open strings.

- **New operations:** `workspaces_create` (`POST /workspaces`), `workspaces_list` (`GET /workspaces`), `workspaces_get` (`GET /workspaces/{id}`), `workspaces_update` (`PATCH /workspaces/{id}`) and `workspaces_usage` (`GET /workspaces/usage`), with the new schemas `Workspace`, `WorkspaceUsageReport` and `WorkspaceUsageRow`. They need a `full_access` key. `POST /workspaces` needs an active paid plan (with a test key too), answers 201 when it creates and 200 when the same `externalId` or `Idempotency-Key` already made one, and never creates an API key. There is no delete, payment or plan change in the API.
- **`Corvo-Workspace` header:** optional on every other API-key operation; names a workspace that uses your plan. Without it the workspace of the key is used. It is refused (`400`) on `/workspaces*` routes and in session requests. Every answer to a key request carries `Corvo-Workspace` with the workspace used.
- **Webhooks:** every event envelope gains the top-level `workspaceId`. The webhooks of the workspace that pays also receive the events of the workspaces that use its plan. `WebhookDelivery` gains the optional `workspaceId` (only on those copies) and its `payload` is now described by the schema `WebhookEvent`.
- **Rate limits:** 300 requests per minute per key and workspace (it was per key), with a ceiling of 1200 per minute per key. The per-workspace limit counts the workspace named in the header.
- **New error codes:** `ERROR_WORKSPACE_NOT_FOUND` (404), `ERROR_WORKSPACE_KEY_NOT_ALLOWED` (403), `ERROR_WORKSPACE_HEADER_NOT_ALLOWED` (400), `ERROR_WORKSPACE_PLAN_REQUIRED` (403), `ERROR_WORKSPACE_PLAN_SHARED` (403), `ERROR_WORKSPACE_EXTERNAL_ID_TAKEN` (409), `ERROR_WORKSPACE_PENDING_DELETION` (409), `ERROR_WORKSPACE_SHARING_UNAVAILABLE` (400, self-hosted) and `ERROR_ACCOUNT_DELETION_PENDING` (409).

Also in this version:

- **NFC-e in more states:** `type: "nfce"` now accepts companies of every state except AM and MA; those two still answer `422 UF_NOT_ENABLED`. A configured state does not guarantee authorization: test it in homologação.
- **NFC-e `urlChave` (description only):** the value is the text the SEFAZ of the state publishes and may come without `http://` or `https://` (GO and RJ now). Add `http://` before making it a link.
- **One list of every type:** `InvoiceSummary` (`invoices_list` with `type=all`) gains `customerName`, `description`, `itemCount`, `scheduledFor`, `portalFlag`, `errorCode` and `errorMessage` (all nullable). `type=all` now accepts `origin` with `integration`, `schedule` or `import`; `dashboard` and `api` stay NFS-e only.
- **Integrations, sale detail:** `IntegrationOperationDetail` (`integrationOperations_get`) gains `remembersCustomer` (boolean): true when the platform names a subscription that always bills the same customer, so confirming the customer on this sale also covers the next charges of that subscription. New `blockReason` `customer_memory_mismatch` (free text field, no schema change): the sale's e-mail differs from the customer remembered for its subscription.
- **Customers:** the `search` of `customers_search` (and the MCP `customer_list` tool) also matches part of the e-mail.

## 0.6.0 (2026-12-16)

Contract `0.6.0` collects what reached `main` after 0.5.0: the NF-e sold through a marketplace (intermediary), the alphanumeric CNPJ and the customer abroad in Clientes. Every change is additive: nothing from 0.5.0 was removed or renamed, and a request valid in 0.5.0 is still valid. Treat `code` and enum values as open strings.

- **NF-e marketplaces (#554):** new operations `nfeMarketplaces_list`, `nfeMarketplaces_save` and `nfeMarketplaces_delete` (`GET`, `POST /companies/{companyId}/nfe-marketplaces` and `DELETE /companies/{companyId}/nfe-marketplaces/{marketplaceId}`), with the new schema `NfeMarketplace` (`id`, `companyId`, `name`, `cnpj`, `storeId`, `createdAt`). They save the platforms a company sells on, to fill the NF-e `intermediary`. The same CNPJ updates the saved one; up to 30 per company. New error codes: `ERROR_MARKETPLACE_CNPJ_INVALID` (422), `ERROR_MARKETPLACES_LIMIT` (409) and `ERROR_MARKETPLACE_NOT_FOUND` (404).
- **NF-e sale presence and intermediary (#540):** `NfeRequest` (body of `invoices_create`, `invoices_validate` and `invoices_resubmit` with `type: "nfe"`) gains the optional `indPres` (1, 2, 3, 4, 5 or 9) and `intermediary` (new schema `NfeIntermediary`: `cnpj` of the platform and `id`, the seller id there, `idCadIntTran`). Without them the NF-e is issued as before (`indPres` 1). With an `intermediary` and no `indPres`, `indPres` is 2. New issue code `NFE_INTERMEDIARY_INVALID` in the `details` of `422 NFE_VALIDATION_FAILED` (for example an invalid CNPJ, or an intermediary with `indPres` 5).
- **Alphanumeric CNPJ (#502):** every CNPJ field and parameter accepts the alphanumeric CNPJ (letters in the first 12 characters, the last 2 are digits), with or without punctuation. The `taxId` of `customers_get`, `customers_update` and `customers_delete` and the `customerTaxId` filter of `invoices_list` have a wider `pattern`.
- **Customer abroad in Clientes (#504):** a customer abroad is now saved after the invoice is accepted. `SavedCustomer` gains `id` (UUID) and `foreign` (new schema `SavedForeignCustomer`: country, NIF or the reason for not having one, and address); its `taxId` is null for a customer abroad. `customers_get`, `customers_update` and `customers_delete` accept that `id` in the `{taxId}` segment, and `customers_search` also matches the start of the NIF.
- **Descriptions only:** `billing_getUsage` explains that `activeCompanies` counts only live (production) companies and that the limit is informative (#551).

## 0.5.0 (2026-12-06)

Contract `0.5.0` adds the **office mode** (an accountant's office issues for many companies with one certificate and the power of attorney each company grants). It is **off by default**: the operator turns it on with `NFSE_PROXY_MODE_ENABLED` and each workspace with `PATCH /settings`. Nothing from 0.4.0 was removed or renamed, and a workspace that does not use the mode sees no change except the new fields below. Treat `code` and enum values as open strings.

- **New operations:** `settings_get` and `settings_update` (`/settings`), `certificates_listOffice`, `certificates_uploadOffice`, `certificates_replaceOffice`, `certificates_removeOffice` (`/certificates`, `/certificates/{id}/replace`, `/certificates/{id}`) and `companies_createBatch` (`POST /companies/batch`, up to 100 CNPJs, one answer per row).
- **`Company`** gains `certificateId`, `dpsSeries`, `proxyStatus` (`unknown`, `ok`, `problem`), `proxyCheckedAt` and `proxyLastError` (a readable text; any CPF or CNPJ in it is hidden). `companies_list` takes `?proxyStatus=`. `companies_update` takes `certificateId` (also needs `nfse.certificates.view`).
- **`Certificate`** gains `purpose` (`company` or `proxy`); `companyId` can be null. For an office certificate `subject` is only the holder name, never the CPF or CNPJ.
- **`dpsSequence_set`** takes `series` (1 to 99999), only before the company reserves its first DPS number.
- **`Invoice`** gains `certificate` (`{ id }` of the certificate that signed) and `authorizedBy` (`{ type, label }`, never the id of a user or key).
- **New error codes** (HTTP errors carry the `ERROR_` prefix; `NFSE_PROXY_NOT_AUTHORIZED` is the `lastErrorCode` of a rejected note and has none): `ERROR_PROXY_MODE_UNAVAILABLE`, `ERROR_PROXY_MODE_DISABLED`, `ERROR_PROXY_MODE_IN_USE`, `ERROR_CERTIFICATE_IN_USE`, `ERROR_CERTIFICATE_NOT_IN_TENANT`, `ERROR_CERTIFICATE_NOT_ACTIVE`, `ERROR_CERTIFICATE_ALREADY_EXISTS`, `ERROR_PROXY_CERTIFICATE_NOT_ALLOWED` (NF-e and NFC-e need the own certificate of the company), `NFSE_PROXY_NOT_AUTHORIZED` (the note was refused for lack of power of attorney), `ERROR_CERTIFICATE_DETACH_NOT_ALLOWED` (`certificateId: null` only detaches an office certificate), `ERROR_DPS_SERIES_LOCKED`, `ERROR_DPS_SERIES_INVALID` and `ERROR_BATCH_TOO_LARGE`. `companies_createBatch` needs the office mode on.

## 0.4.0 (2026-11-28)

Contract `0.4.0` has **113 operations** (0.3.0 had 94 in the published file; the 13 new `operationId`s are listed below, and the `Since` column of [README.md](./README.md) marks them `0.4.0`). Nothing from 0.3.0 was removed or renamed, and nothing about NFS-e changed: every change is additive. Treat `code` and enum values as open strings.

### Summary

- **Yearly MEI limit:** `meiLimit_get` (`GET /companies/{id}/mei-limit`) and `meiLimit_setManualRevenue` (`PUT /companies/{id}/mei-limit/manual-revenue`). `Company` and `CnpjProfile` gain `openingDate`, which `companies_create` and `companies_update` accept. `invoices_calculate`, `invoices_validate` and `invoices_create` can carry the warnings `MEI_LIMIT_EXCEEDED` and `MEI_LIMIT_TOLERANCE_EXCEEDED` (optional `warnings`; the note is issued anyway).
- **NF-e and NFC-e on `/v1/invoices`**, chosen by `type` (`nfe`, `nfce`; absent means NFS-e). Open to every account, test environment (homologação) only: production answers `422 NFE_PRODUCTION_DISABLED`. Details in the two sections below.
- **Product tax calculation:** `invoices_calculate` (`POST /invoices/calculate`) accepts `type: "nfe"` or `"nfce"` and answers, per item and in total, the approximate tax value (Lei 12.741/2012, IBPT table of the issuer's state), the CSOSN 101 credit and the IBS/CBS group (null while the NF-e does not require it). Without the table or the NCM the approximate value is omitted with a warning. `invoices_get` of an NF-e/NFC-e gains `items[].fiscal`. The company NF-e settings gain `pCredSN` (required for CSOSN 101); CSOSN 101 and 500 are accepted.
- **Validate:** `invoices_validate` (`POST /invoices/validate`), dry-run of an NF-e or NFC-e; `?includeXml=true` adds the XML.
- **Correction letter:** `invoices_correct` (`POST /invoices/{id}/corrections`, NF-e only, up to 20 per note).
- **Inutilization and number gaps:** `invoices_createInutilization`, `invoices_listInutilizations` (`/invoices/inutilizations`) and `invoices_numberGaps` (`GET /invoices/number-gaps`), for model 55 and 65.
- **NF-e settings:** `companies_getNfeSettings` / `companies_updateNfeSettings` (`/companies/{id}/nfe-settings`), with `?check=sefaz` and `readiness`.
- **Fiscal events and fixes:** `invoices_listEvents` answers the timeline of states and fiscal events of an NF-e; `invoices_resubmit` (`PUT /invoices/{id}`), `invoices_sync` and `invoices_discard` for a rejected note.
- **Find a note by your own reference:** `invoices_getByExternalId` (`GET /invoices/external/{externalId}`) answers the note (NFS-e, NF-e or NFC-e) like `invoices_get`; none is `404`, more than one is `409 EXTERNAL_ID_AMBIGUOUS` with `details`, an array with one entry per match (`id`, `type`, `status`, `createdAt`). The exact `externalId` filter of `invoices_list` now also works for `type=nfe`, `nfce` and `all`.
- **Product favorites:** `serviceFavorites_*` take `kind: "product"` (`?kind=product` lists the products) next to the service favorites.
- **Webhooks:** `nfe.*` and `nfce.*` events, with `data.documentType` and `data.documentId`.
- **E-mail and PDF/XML links:** `invoices_sendEmail` (`POST /invoices/{id}/email`) also sends NF-e and NFC-e and accepts `regenerateLink`; the e-mail carries direct download buttons instead of attachments.

### Contract corrections in 0.4.0

The 0.3.0 file left some NF-e and NFC-e routes without a declared body or parameter; they are now typed. Wire behaviour did not change.

- **Request bodies** are now declared for `invoices_validate` (same as `invoices_create` for `type` `nfe` or `nfce`), `invoices_resubmit` (`NfeRequest`), `invoices_correct` (`{ correction }`, 15 to 1000 characters) and `invoices_createInutilization` (`companyId`, `type`, `series`, `start`, `end`, `justification` of 15 to 255 characters).
- **`invoices_calculate`** answers `ProductCalculation` for `type` `nfe` or `nfce`: `items[]` (`nItem`, `vProd`, `vTotTrib`, `icmsSn`, `approximateTaxes`, `ibsCbs`, `warnings`), `totals` and `warnings`, each warning being `{ code, message }`.
- **`companies_getNfeSettings`** now lists the `check` query parameter (`sefaz`).
- **`invoices_getByExternalId`:** the `409 ERROR_EXTERNAL_ID_AMBIGUOUS` answer carries `details` as an array, like every other error, with one entry per note (`id`, `type`, `status`, `createdAt`). (It was never released, so no client depends on another shape.)

### Other changes in this version

- **Foreign trade for a customer abroad (fixes Sefin E0330):** `ServiceDto` (request of `invoices_create` and `invoices_calculate`) and `ServiceSnapshotDto` (the invoice answers) gain the optional `foreignTrade` object (new schema `ForeignTrade`, DPS `serv/comExt`). Required inside it: `serviceMode`, `relationship`, `currency`, `amountInCurrency`, `supportMechanismProvider`, `supportMechanismTaker`, `temporaryGoodsMovement`; optional: `importDeclarationNumber`, `exportRegistrationNumber`, `invoiceNumber`, `exchangeContractNumber`, `sendToMdic`, `resultCountry`. A request with `customer.foreign` and without `service.foreignTrade` now answers `422` (message in Portuguese) before queueing. MCP: `foreign_trade` in `nfse_issue`, `nfse_issue_batch` and `nfse_calculate`.

- **MCP, superseding the confirmation rule below:** send `confirm: true` with the `confirmation_token` of the preview, and in live connections `nfse_issue`, `nfse_repeat`, `nfe_repeat`, `nfe_correct`, `nfse_review`, `schedule_update`, `schedule_resume`, `schedule_cancel`, a `certificate_upload` that replaces a certificate and an `nfse_email_resend` to a new address preview first too. The HTTP API is unchanged.
- **MCP, breaking for clients that call these tools directly:** `import_emit`, `nfse_issue_batch`, `nfse_cancel` (also with `type` `nfe` and `nfce`), `nfse_substitute`, `nfe_inutilize`, `customer_delete` and `credits_purchase` now take an optional `confirm` boolean. Without `confirm: true` they change nothing and answer `{ status: "preview", done: false, message, preview }`; call again with `confirm: true` to act. A single `nfse_issue` is unchanged. Every tool in `tools/list` now carries MCP `annotations` (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). The REST routes are not affected.
- MCP: `nfe_validate` may answer `warnings` (non-blocking, from the last SEFAZ check kept for the company: it may not be able to issue, or was never checked); `nfe_settings_get` and `nfe_settings_update` no longer show the deprecated `nfceAutoOffline`. `GET /companies/{id}/nfe-settings` now answers `registrationWarning` with the last known warning (as `PUT` does), `readiness.status` `sefaz_rejected` (cStat 257) is kept as the last answer, and `PUT` keeps the stored `nfceAutoOffline` when it is not sent. Additive.
- `readiness.status` of `GET /companies/{id}/nfe-settings?check=sefaz` gains `sefaz_rejected` (the SEFAZ answered the consulta with a rejection) and `readiness` gains `sefazCStat` and `sefazReason` (null otherwise), so the person sees what the SEFAZ said. Additive.
- `POST /invoices/{id}/email` now also sends an authorized NF-e or NFC-e again (the XML and the DANFE or DANFCE), to the recipient or to the `email` in the body; same `202` answer `{ emailId, status }` and same codes (`DOCUMENTS_NOT_READY`, `INVOICE_CANCELLED_NO_EMAIL`, `CUSTOMER_EMAIL_MISSING`, `IDEMPOTENCY_KEY_INVALID`). Nothing changes for NFS-e.
- The accountant monthly package now also carries the NFC-e (folder `nfce/`); `nfe-resumo.csv` gets a last column, `modelo` (55 or 65).
- MCP: new tool `nfe_repeat` (issue a new NF-e or NFC-e copying a previous one; code `NFE_REPEAT_NOT_NORMAL` for a note that is not a normal sale); `nfse_email_resend` takes `type`.
- `GET /companies/{id}/nfe-settings` (`companies_getNfeSettings`) gains `?check=sefaz` and a `readiness` field (null when never checked). With `check=sefaz` it asks the SEFAZ "Consulta Cadastro" with the company certificate and answers `status` (`ready`, `ie_suggested`, `ie_choose`, `no_registration`, `not_enabled`, `not_credentialed`, `ie_mismatch`, `unavailable`, `no_certificate`, `company_incomplete`), a plain `message` and `suggestedStateRegistration`; without it no SEFAZ call is made and `readiness` is the last conclusive answer kept. There is no separate readiness route. MCP: `nfe_settings_get` takes `check_sefaz`. `PUT /companies/{id}/nfe-settings` may now leave `stateRegistration` out (the IE the SEFAZ has is used when exactly one is enabled; else `422 STATE_REGISTRATION_REQUIRED`), answers `registrationWarning` when the SEFAZ says the saved IE will be refused, and an NF-e/NFC-e is stopped with `422 STATE_REGISTRATION_NOT_ENABLED` when a fresh consulta says so. Additive.
- `GET /fiscal-portal/status` answers a new field, `connection` (`state`, `since`, `ourSide`): what the connection tests see (`ok`, `portal_down`, `gov_unreachable_from_us`, `no_internet`, `emission_failures`). Additive; invoices wait in the queue in every state.

### NFC-e in test mode (homologação)

NFC-e (consumer sale, model 65) joins the same `/invoices` routes with `type: "nfce"`. It is open to every account (no release; production answers `422 NFE_PRODUCTION_DISABLED` until it is turned on), runs only against the SEFAZ test environment and starts in SP. Nothing about NFS-e or NF-e changed: the NFC-e only adds values and optional fields.

- `invoices_create`, `invoices_validate` and `invoices_resubmit` accept the NFC-e body (`recipient` optional, `indPres` 1, 4 or 5, `payments[].card`; no `natOp`); the `202` answer is `{ type: "nfce", id, status, replayed? }`. `invoices_list` takes `type=nfce`, and `type=all` also brings the NFC-e.
- `invoices_get` of an NFC-e adds `qrCode` and `urlChave`. `invoices_downloadPdf` answers the DANFCE (80 mm cupom); `?layout=a4` answers the same note on an A4 page (the NF-e and the NFS-e ignore `layout`).
- `invoices_correct` on a NFC-e answers `422 INVOICE_OPERATION_NOT_SUPPORTED` (there is no correction letter). `invoices_cancel` is meant for the first 30 minutes. `invoices_createInutilization` and `invoices_numberGaps` take `type=nfce`.
- Company settings (`companies_getNfeSettings` / `companies_updateNfeSettings`) gain `nfceDefaultSeries` (0 to 999, default 1).
- New codes (open string): `NFCE_CONSUMER_ID_REQUIRED`, `NFCE_DELIVERY_ADDRESS_REQUIRED`, `NFCE_IND_PRES_INVALID`, `NFCE_CARD_DATA_REQUIRED`, `NFCE_CARD_BRAND_INVALID`, `NFCE_CARD_NOT_ALLOWED`, `NFCE_NO_PAYMENT_AMOUNT`, `NFCE_SCOPE_NOT_SUPPORTED`.
- New webhook events, with `data.documentType: "nfce"`: `nfce.document.authorized`, `.rejected`, `.denied`, `.failed`, `.reconciliation_required`, `.manual_review`, `.documents_ready`, `.email_sent`, `.email_failed`, `.cancelled`, `.cancellation_rejected`, and `nfce.inutilization.completed` / `nfce.inutilization.rejected`.
- MCP: `type: "nfce"` in `nfse_issue`, `nfse_list` (and `all`), `nfse_get`, `nfse_cancel`, `nfse_review` and the downloads; `nfe_validate` takes `type`; `nfe_inutilize` and `nfe_number_gaps` take `model` 55 or 65; `nfe_settings_update` takes `nfce_default_series`.

### NF-e in test mode (homologação)

NF-e (goods, model 55) joins the API **inside the existing `/invoices` routes**, chosen by a `type`. It is open to every account (no release; production answers `422 NFE_PRODUCTION_DISABLED` until it is turned on), runs only against the SEFAZ test environment, and is for Simples Nacional / MEI companies in every state. Corvo does not calculate NF-e taxes: the caller sends CFOP, NCM and CSOSN.

#### Note for SDK and client generators: nothing about NFS-e changed

- No NFS-e route, field, enum value, status or error code was renamed or removed. A request without `type` is an NFS-e, and an NFS-e answer still has no `type` (absent means `nfse`).
- `invoices_create` accepts `type: "nfe"` in the body; its `202` answer for an NF-e (`200` when the same `Idempotency-Key` is repeated) is `{ type: "nfe", id, status, replayed? }`. `invoices_list` takes `type=nfse|nfe|all` (default `nfse`): `nfe` lists NF-e, `all` answers a summary shape with a keyset cursor, and the NFS-e-only filters (`from`, `to`, `externalId`, `customerTaxId`, `origin`) are refused with `400` for `nfe` and `all`.
- Every route that has an `{id}` (`invoices_get`, `_cancel`, `_listEvents`, `_downloadXml`, `_downloadPdf`, `_createDownloadUrl`) finds the document by its id, so the same operation serves both types. An operation that exists for only one type answers `422 INVOICE_OPERATION_NOT_SUPPORTED` when asked for the other (for example `invoices_correct`, `invoices_discard` or inutilization for an NFS-e). The cancel body of an NF-e is `{ justification }` (15 to 255 characters), not `{ reason, description }`.
- An NF-e issue (`POST`) and a resubmission (`PUT`) require the `Idempotency-Key` header (1 to 200 characters); for an NFS-e it stays optional.
- Treat `code` as an open string: new ones appear (`NFE_VALIDATION_FAILED`, `COMPANY_NFE_INCOMPLETE`, `STATE_REGISTRATION_INVALID`, `UF_NOT_ENABLED`, `NFE_PRODUCTION_DISABLED`, `NFE_INVALID_STATE`, `JUSTIFICATION_LENGTH`, `CORRECTION_LENGTH`, `CORRECTION_LIMIT_REACHED`, `INUTILIZATION_RANGE_*`, `IDEMPOTENCY_KEY_*`, `INVOICE_OPERATION_NOT_SUPPORTED`, ...). NF-e errors add `type` (`communication`, `validation` or `configuration`).

#### New operations (tag `NF-e` for the company settings; the others are tagged `Invoices`)

| Operation | Route | What it does |
| --- | --- | --- |
| `companies_getNfeSettings` / `companies_updateNfeSettings` | `GET` / `PUT /companies/{id}/nfe-settings` | IE, CRT, default series, nature of the operation and CSOSN; `missing` lists what the company still lacks |
| `invoices_validate` | `POST /invoices/validate` | Dry-run of an NF-e (`type` in the body); `?includeXml=true` adds the XML |
| `invoices_resubmit` | `PUT /invoices/{id}` | Fix and send a rejected NF-e again, same number |
| `invoices_sync` | `POST /invoices/{id}/sync` | Ask the SEFAZ about the note by its access key |
| `invoices_discard` | `POST /invoices/{id}/discard` | Give up a rejected NF-e |
| `invoices_correct` | `POST /invoices/{id}/corrections` | Correction letter (CC-e), up to 20 per note |
| `invoices_createInutilization` / `invoices_listInutilizations` | `POST` / `GET /invoices/inutilizations` | Inutilize a range of numbers (`type` required) |
| `invoices_numberGaps` | `GET /invoices/number-gaps?type=nfe` | Skipped numbers per company and series |

Existing operations that gained the NF-e behaviour: `invoices_create`, `invoices_list`, `invoices_get`, `invoices_cancel`, `invoices_listEvents` (for an NF-e it answers the timeline of states and fiscal events, not paginated), `invoices_downloadXml` (authorized `nfeProc`), `invoices_downloadPdf` (DANFE) and `invoices_createDownloadUrl`.

#### Webhooks

New events, with `data.documentType: "nfe"` and `data.documentId` instead of `invoiceId`: `nfe.document.authorized`, `.rejected`, `.denied`, `.failed`, `.reconciliation_required`, `.manual_review`, `.cancelled`, `.cancellation_rejected`, `.corrected`, `.documents_ready`, `.email_sent`, `.email_failed`, and `nfe.inutilization.completed` / `nfe.inutilization.rejected`. The NFS-e events and their payload did not change; the filter by `invoiceId` keeps working.

#### MCP

`nfse_issue`, `nfse_list`, `nfse_get`, `nfse_cancel`, `nfse_review`, `nfse_get_download_url` and `nfse_download_pdf` take an optional `type` (`nfse` default, `nfe`; `nfse_list` also `all`); without it they behave exactly as before. New tools, listed for every account: `nfe_validate`, `nfe_correct`, `nfe_inutilize`, `nfe_number_gaps`, `nfe_settings_get`, `nfe_settings_update`.

## 0.3.0 (2026-11-24)

### Breaking changes

Update these first. Each one changes something an SDK built for 0.2.0 sends or reads.

1. **Plan slugs were renamed.** `developer`, `growth`, `scale` and `volume` no longer exist. The slugs are now `free`, `solo`, `equipe`, `empresa` and `escala` (plus `self-hosted` on a self-hosted instance). Where it shows: `plan.slug` in `GET /billing/plan` and `slug` of each item in `GET /credits/plans`. Do not hard-code the list: treat the slug as an open string and read the allowances from the plan (`monthlyCreditAllowance`: `solo` 100, `equipe` 250, `empresa` 600, `escala` 1200; extra notes cost R$ 0,99).
2. **`POST /invoices` with `options.type` `SCHEDULE` no longer answers with an invoice.** `SCHEDULE` and the new `RECURRING` create a *schedule* and answer `202` with it (see `Schedule`, `snake_case` fields). The note only exists when the schedule runs (09:00 America/Sao_Paulo, Monday to Friday; a weekend date runs on Monday). `competenceDate` is now the date of the first run and must be from tomorrow on. Handle both bodies in `invoices_create`: `data` is an `Invoice` for `IMMEDIATE` and a `Schedule` otherwise. Follow the runs with `schedules_listRuns`.
3. **`GET /credits` changed its fields.** `overageUnits` and `overageAmountCents` are gone (there is no overage billing). `balance` is now the plan notes left plus the loose notes bought separately (plan notes of a lapsed plan count 0). New: `planRemaining`, `avulsoBalance`. `hardLimit` stays.
4. **`GET /billing/plan` changed its fields.** `usage.overage_units` and `usage.overage_amount_cents` are gone; `usage.avulso_balance` is new. `subscription` gained `stripe_portal_available` (boolean), `stripe_subscription` (boolean: `true` while the account has a live Stripe subscription) and `pix_subscription` (an object with the active or pending Pix subscription, or `null`). `plan.monthly_price_cents` follows the new price table. The 404 of a workspace without a plan now has `code: "NO_PLAN_ASSIGNED"`.
5. **`POST /credits/purchase/preview` is now `GET /credits/purchase/preview?units=N`.** The old route only answered `410 Gone`. The new one prices a one-off purchase: `{ units, unitPriceCents, totalCents }` (R$ 0,99 each, at least 3 notes, whole numbers). Buying is done in the dashboard.
6. **A test key can no longer reach live webhooks.** Webhooks created with an API key are tied to that key's environment (`environment` is `test` or `live`) and only receive its events; `GET /webhooks`, `GET /webhooks/deliveries` and the delivery stats show only the key's environment. A client that managed live webhooks with a `corvo_test_` key must use a `corvo_live_` key. (Integration connections and operations follow the same rule from their first release.)
7. **Webhook destinations are checked more strictly.** URLs that resolve to private, loopback, link-local, CGNAT, benchmarking, multicast or NAT64/6to4 addresses are refused when the webhook is registered and when it is delivered.

### Corrections of the documented shapes

The old Swagger (served only in development) did not match the real answers. If an SDK model was copied from it, check these against `openapi.json`:

- **Invoice.** The API returns the stored fields plus the derived `documentsStatus` (`pending` or `ready`), `emailStatus` and `stage`. It has `documentsReadyAt`, `lastEmailStatus` and `lastEmailSentAt`. The fields `documentsReady` and `lastEmail` shown by the old Swagger do not exist in the invoice (`documentsReady` exists only inside webhook payloads). Dates are ISO 8601; unknown values are `null`, not absent.
- **Envelope.** Every JSON answer is `{ data }` (lists add `pagination`), with two exceptions: `GET /health/live` answers the bare status object, and the file downloads (`invoices_downloadXml`, `invoices_downloadPdf`, `invoicePackage_download`, `imports_downloadTemplate`, `imports_downloadErrors`) answer the file itself, not JSON. `invoices_calculate` answers `{ data: InvoiceCalculation }`, not the bare calculation.
- **Numbers.** `Invoice.nfseNumber` and `Invoice.dpsNumber` are JSON integers (`int64`, at most 15 digits, so safe in JavaScript); the leading zeros of the printed number are not kept. `PackageSummary.total` is a decimal string (`"1234.50"`); money elsewhere is a number or `...Cents`.
- **Nullable fields.** Where a field can be `null` the schema says so (`nullable`, and `null` is listed in enums such as `emailStatus`, `cancellationReason` and `portalFlag`; an optional object is `anyOf` the object or `null`). `Company.tradeName`, the `address*` fields and the rates are `null` when not set.
- **Lists** answer `{ data, pagination: { limit, hasMore, nextCursor } }` (camelCase). The cursor is opaque. In `customers_search` and the schedule lists it is the offset of the next page, still to be passed back untouched.
- **Errors** are `{ statusCode, code, message, details?, requestId }`; a few feature codes have no `ERROR_` prefix (`CNPJ_INVALID`, `CNPJ_LOOKUP_UNAVAILABLE`, `CHECKOUT_INVALID`, `PACKAGE_TOO_LARGE`, `NO_PLAN_ASSIGNED`, `DPS_NUMBER_BELOW_CURRENT`, ...). `code` is not an enum: new codes appear.
- **Casing.** `GET /billing/plan`, `/schedules` and `/imports` answer in `snake_case`; everything else in `camelCase`.
- **Invoice statuses** (10, unchanged): `queued`, `processing`, `authorized`, `rejected`, `retry_pending`, `reconciliation_required`, `manual_review`, `failed`, `cancelling`, `cancelled`. New transitions: `authorized` can go straight to `cancelled` (the Sefin cancelled it because a substitute was authorized, or the cancellation was made on the national portal); `manual_review` can be resolved to `reconciliation_required`, `authorized` or `rejected` (see `invoices_review`).

### New operations

| Area | Operations |
| --- | --- |
| Invoices | `invoices_substitute` (`POST /invoices/{id}/substitute`), `invoices_review` (resolve `manual_review`), `invoicePackage_download` / `invoicePackage_summary` (monthly ZIP for the accountant), `fiscalPortal_status` |
| Companies | `dpsSequence_get` / `dpsSequence_set` / `dpsSequence_check` / `dpsSequence_confirm` (check the numbering with the government before the first note; error `DPS_NUMBERING_CHECK_UNAVAILABLE`; continue the DPS numbering from another system; error `DPS_NUMBER_BELOW_CURRENT`), `accountantPackage_get` / `_update` / `_send` / `_listSends` |
| Customers | `cnpj_lookup` (`GET /cnpj/{cnpj}`), `customers_search`, `customers_get`, `customers_update`, `customers_delete` |
| Service favorites | `serviceFavorites_list` / `_create` / `_delete` |
| Schedules | `schedules_list` / `_get` / `_update` / `_pause` / `_resume` / `_cancel` / `_listRuns` |
| Imports | `imports_start` / `_list` / `_get` / `_emit` / `_listRows` / `_updateRow` / `_discard` / `_downloadTemplate` / `_downloadErrors` |
| Integrations | `integrations_listProviders`, `integrationConnections_*` (create, list, get, validate, updateCredentials, activate, pause, disconnect, listRules, replaceRules, listEvents, listOperations), `integrationOperations_completeCustomer` / `_retry` |
| Credits | `credits_previewPurchase` (see breaking change 5) |
| Plans | `plans_list` and `plans_get` (`GET /plans`, `GET /plans/{slug}`): the public price list of the paid plans, with `monthlyAllowance`, `basePriceCents`, `monthlyEquivalentCents` and `chargeTotalCents` for the `monthly` or `annual` cycle. They need no API key |
| Health | `health_live` (existed, now documented) |

The fiscal profile and the service tax profile routes (`fiscalProfiles_*`, `serviceTaxProfiles_*`) already existed in 0.2.0; they are documented now.

### New and changed fields

Requests (`POST /invoices`, `POST /invoices/calculate`, batch items, schedules):

- `options.type` accepts `RECURRING`, with `options.recurrence: { frequency: WEEKLY | BIWEEKLY | MONTHLY, endsOn? }` (required for `RECURRING`, refused otherwise).
- `purchaseOrder` (up to 60 characters, DPS `xPed`) and `notes` (up to 2000, DPS `xInfComp`) on the invoice. They come back in `serviceSnapshot.purchaseOrder` and `serviceSnapshot.notes`.
- `customer.foreign` for a customer outside Brazil (`taxId` or `noTaxIdReason`, `country`, `postalCode`, `city`, `region`, `street`, `number`, `district`, `complement?`). It cannot be combined with `customer.taxId` or `customer.address`; `customer.name` is then required.
- `customer.name` may be omitted when the customer was already saved: it is filled from the CPF/CNPJ.
- `GET /invoices` accepts `customerTaxId` (CPF or CNPJ, digits).
- `POST /invoices/{id}/email` accepts `{ email }` to send to another address than the customer's.
- `POST /invoices/{id}/substitute` replaces an authorized invoice: only `description` (why), `service.description`, `purchaseOrder` and `notes` can change.
- Company: `municipalityAgreement` (what the Receita says about the municipality's adhesion to the national system).

Responses:

- Invoice: `substitutesInvoiceId`, `substitutionDescription` (on a substitute), `portalFlag` (`taker_rejected` or `blocked`, from the national portal).
- Invoice events: `source` (`portal` or `null`), `portalEvent`, `portalNsu`.
- Webhook event type `nfse.invoice.taker_rejected` (the customer rejected the invoice on the portal). The full list is `WebhookEventType` in the document: 12 `nfse.invoice.*` types.
- Error codes added: `ERROR_INVOICE_NOT_SUBSTITUTABLE`, `ERROR_SCHEDULE_NOT_FOUND`, `ERROR_SCHEDULE_LIMIT`, `ERROR_SCHEDULE_STATE`, `ERROR_IMPORT_*`. `lastErrorCode` of an invoice can be a Sefin rule (`E0014`, ...) or a Corvo code such as `DPS_NUMBER_ALREADY_USED`.

### Behavior changes that are not breaking

- `GET /invoices/overview` without `period` now answers the documented 7 days (it answered 30 days and left `period` out of the body).
- `POST /imports/{id}/emit` and `POST /invoices/{id}/email` accept a request without a body: `requestBody.required` is `false`, and the schemas stay documented (`EmitImport` with the optional boolean `sendEmail`, `RequestInvoiceEmail` with the optional `email`). A call to `imports_emit` without a body answered 500 and now works.
- Request integers are typed `integer`: `SetDpsSequence.lastNumber` (`int64`, 0 to 999999999999999, required), `CreateServiceFavorite.amountCents` (`int64`, at least 1) and `CursorPagination.limit`. SDKs that generated `number`/`double` for them should now use an integer type.
- `PATCH /companies/{id}` no longer lists `taxId` in the request: the CNPJ cannot change (the same value is ignored, any other is a 422).
- `POST /invoices/batches`: `results[].error.details` is a list of issues (it was documented as an object).

- A competence date in the future is refused for an immediate emission (`422` with `ERROR_FUTURE_DATE` in `details[].code`; Sefin rule `E0015`); use `SCHEDULE` to issue later. `competenceDate` may be at most 15 days ahead (31 for `RECURRING`).
- Test-environment DPS numbering starts at a high number so it does not collide with notes issued before (`E0014`). Use `dpsSequence_set` to continue from the last number issued elsewhere.
- A MEI or Simples Nacional issuer can only change the description, the purchase order and the notes in a substitute (`E0061`).
- Removing a member from the workspace revokes the API keys that member created.
- `GET /webhooks/deliveries` takes the filters `invoice_id`, `event_type` and `status`, and `hours` may be up to 720 (30 days); a larger value is a 400. Each `WebhookDelivery` has the new `invoiceId` (`null` for events without an invoice, such as `webhook.test`).

## 0.2.0 (2026-10-26)

First contract the SDKs were written for. It was never published as a document: it had to be read from the controllers.
