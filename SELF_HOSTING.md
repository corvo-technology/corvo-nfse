# Self-hosting Corvo NFS-e

Run Corvo on your own infrastructure with Docker Compose. Use the local stack to explore the application, then configure production with your domains and external services.

## Choose an environment

| Environment | Compose files | Env file | Document storage |
| --- | --- | --- | --- |
| Production | `deploy/docker-compose.yml` | `deploy/.env` | External S3 bucket |
| Production on Dokploy | `deploy/docker-compose.dokploy.yml` | `deploy/.env` (pasted in Dokploy) | External S3 bucket |
| Local testing | Main file + `deploy/docker-compose.local.yml` | `deploy/.env.local` | Local S3 on disk (VersityGW, `s3data` volume) |

Production and local stacks use separate project names and volumes: `corvo-nfse` and `corvo-nfse-local`. Both publish web and API on the same default host ports, so run one at a time or change the ports for one stack.

The local containers use `NODE_ENV=development` so browser sessions work over HTTP on localhost. The fiscal `test`/`live` setting is separate and uses the `x-corvo-environment` header.

## Generate your env files

Install Docker with Compose v2 and Node.js 24. Yarn is optional for Docker; install Yarn 1.22.22 if you want to use the root command shortcuts.

```bash
git clone https://github.com/corvo-technology/corvo-nfse.git
cd corvo-nfse
node scripts/setup-env.mjs
```

The setup creates these files only when they are missing:

| File | Used by |
| --- | --- |
| `deploy/.env` | Production Docker stack |
| `deploy/.env.local` | Local Docker stack |
| `api/.env` | Backend development outside Docker |
| `web/.env.local` | Frontend development outside Docker |

Passwords and internal signing/encryption keys are generated automatically. Files use permission `0600`; existing files are preserved. Fill in external credentials yourself. Keep the generated encryption keys with your backups: stored certificates and secrets depend on them.

## Local testing

```bash
docker compose --env-file deploy/.env.local \
  -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml \
  up -d --build --wait --wait-timeout 180
```

Open the dashboard at `http://localhost:4000` and the API reference at `http://localhost:4000/en/docs`. The API listens at `http://localhost:3000/v1`.

The stack includes web, API, worker, a migrations job, PostgreSQL, Redis, and a local S3 (VersityGW). The S3 service creates the `corvo-nfse` bucket automatically and keeps the documents (XML and PDF) on disk in the `s3data` volume, so they survive restarts of the container, of Docker and of the machine, like the database. Only removing the volumes (`down -v`) deletes them. Its endpoint is `http://s3.localhost.localstack.cloud:4566`; the Compose network provides that hostname as an alias, and it resolves to localhost from the host.

**Upgrading a local stack that still runs LocalStack:** the S3 service is now called `s3` instead of `localstack`. Start it once with `--remove-orphans` (`yarn local:up` already passes it), or the old `localstack` container keeps `127.0.0.1:4566` and `s3` fails to start:

```bash
docker compose --env-file deploy/.env.local \
  -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml \
  up -d --build --remove-orphans --wait --wait-timeout 180
```

The old `corvo-nfse-local_localstackdata` volume did not hold the S3 objects (LocalStack's free edition keeps S3 in memory) and can be removed with `docker volume rm corvo-nfse-local_localstackdata`.

To copy the stored documents out of the local stack (for a backup, for example): `docker compose --env-file deploy/.env.local -f deploy/docker-compose.yml -f deploy/docker-compose.local.yml cp s3:/data/gw/corvo-nfse ./documents`.

### Email and billing

Local services can start with the generated configuration. To send login codes and invoice emails, configure a transport in `deploy/.env.local` for local testing or `deploy/.env` for production. Use a sender authorized by your provider.

Invoice emails (NFS-e, NF-e and NFC-e) carry download links built from `PUBLIC_API_URL`. When that address only opens on your own machine (`localhost`, `*.localhost`, `127.x`, `::1`, `0.0.0.0` or `host.docker.internal`), as in a local install, the customer could not open the links, so the email attaches the PDF and the XML instead and says so. A LAN address such as `192.168.x.x` counts as public and keeps the links. Above 10 MB for the two files together, it keeps the links and logs an error, since the customer cannot open them: put the API on a public address in that case.

**Resend-compatible HTTP API (default).** This example uses MillionSend.

```dotenv
EMAIL_PROVIDER=resend
RESEND_API_KEY=your_email_provider_api_key
RESEND_BASE_URL=https://api.millionsend.com
EMAIL_FROM=Corvo <noreply@yourdomain.com>
```

**SMTP relay.** Set `EMAIL_PROVIDER=smtp` and supply your relay's URL.

```dotenv
EMAIL_PROVIDER=smtp
SMTP_URL=smtp://user:password@smtp.example.com:587
EMAIL_FROM=Corvo <noreply@yourdomain.com>
```

Use `smtp://` for required STARTTLS (default port 587) or `smtps://` for implicit TLS (default port 465). Percent-encode special characters in the username and password. Omit both credentials if your relay accepts unauthenticated connections. SMTP may deliver another copy if the connection drops after the relay accepts the message and Corvo retries.

**Microsoft Graph (Exchange Online).** Set `EMAIL_PROVIDER=graph` to send from a Microsoft 365 mailbox through an Entra ID app registration (OAuth2 client credentials, no SMTP AUTH).

```dotenv
EMAIL_PROVIDER=graph
GRAPH_TENANT_ID=your_tenant_id
GRAPH_CLIENT_ID=your_client_id
GRAPH_CLIENT_SECRET=your_client_secret
GRAPH_SENDER=noreply@yourdomain.com
EMAIL_FROM=Corvo <noreply@yourdomain.com>
```

Grant the app the **Mail.Send** application permission with admin consent, and restrict it to the sender mailbox with an Exchange application access policy (`New-ApplicationAccessPolicy -AccessRight RestrictAccess`). Messages always leave from `GRAPH_SENDER`; the display name from `EMAIL_FROM` (or the issuing company's name) is kept, and a different sender address becomes the reply-to. Graph accepts only custom headers starting with `X-`, so `List-Unsubscribe` is not sent. A single request carries at most about 3 MB of attachments. `GRAPH_LOGIN_URL` and `GRAPH_BASE_URL` change the endpoints for national clouds.

**Weekly summary sender.** The Friday summary is sent from `EMAIL_FROM`. Set `WEEKLY_SUMMARY_FROM=Name <you@yourdomain.com>` to use another sender; your provider must be allowed to send from that address, or it refuses every summary.

**Brand name in internal emails.** The login code, invitations and account notices say "Corvo" in the header and text. Set `EMAIL_BRAND_NAME=Your Company` (optional, any transport) to show your own name there instead. It changes only the displayed name: logo, colors and links stay, and invoice emails to your customers keep using the issuing company's name. Unset or empty keeps "Corvo".

**Separate sender for NFS-e emails.** If one installation issues for two businesses, the NFS-e email to the customer can leave through its own SMTP account. Both variables are optional:

```env
NFSE_SMTP_URL=smtp://user:password@smtp.example.com:587   # smtp:// (STARTTLS) or smtps:// (TLS)
NFSE_EMAIL_FROM=Fulano Serviços <fulano@example.com>      # full From header
```

- Only the NFS-e delivery job uses them. NF-e, NFC-e and the internal emails stay on `EMAIL_PROVIDER`.
- With `NFSE_EMAIL_FROM` set, the From is exactly that value (address and name).
- With only `NFSE_SMTP_URL`, the sender name stays the issuing company's name and the address is the transport's `EMAIL_FROM`.
- With only `NFSE_EMAIL_FROM` (no `NFSE_SMTP_URL`), it is applied on the default transport, so that transport must be allowed to send from that address (Resend/MillionSend need a verified domain; Graph always sends from `GRAPH_SENDER` and turns a different address into the reply-to).
- Neither set: nothing changes.

In `self_hosted` mode there is no billing to test. The Stripe placeholder values are ignored.

Rerun `up` after changing an env file. With Yarn, the shortcuts are `yarn local:up`, `yarn local:logs`, and `yarn local:down`.

## Production

Edit `deploy/.env` using [the production example](deploy/.env.example).

| Setting | What to enter |
| --- | --- |
| `APP_ORIGIN` | Public HTTPS frontend origin, without a path or trailing slash. |
| `PUBLIC_API_URL` | Public HTTPS API origin, without `/v1` or a trailing slash. |
| `STORAGE_S3_BUCKET` | Name of an existing bucket. |
| `STORAGE_S3_ENDPOINT` | External HTTPS endpoint for your S3 service. |
| `STORAGE_S3_REGION` | Region expected by your S3 service. |
| `STORAGE_S3_ACCESS_KEY_ID` / `STORAGE_S3_SECRET_ACCESS_KEY` | Credentials that can access the bucket. |
| `EMAIL_PROVIDER` / `EMAIL_FROM` / `EMAIL_BRAND_NAME` / `NFSE_SMTP_URL` / `NFSE_EMAIL_FROM` | Choose a transport (`resend`, `smtp` or `graph`) and its authorized sender in [Email and billing](#email-and-billing). |
| `DEPLOYMENT_MODE` | `self_hosted` (written by setup) turns billing, credits and plan limits off, so `STRIPE_*` is not needed. `cloud` is the paid service; going back to `cloud` is not supported. |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated, lowercase e-mails that become platform admins; empty = nobody. The e-mail must be verified. In self-hosted mode the credit grant does not exist. |
| `AUTH_SIGNUP_MODE` | Who can create a **new** account: `closed` (default when self-hosted: only `PLATFORM_ADMIN_EMAILS` and e-mails with an open invitation **sent by a platform admin**; an invitation sent by any other member only works for people who already have an account), `allowlist` (also the e-mails or `@domains` in `AUTH_SIGNUP_ALLOWLIST`) or `open` (anyone who proves an e-mail, by code or Google/GitHub). People who already have an account always sign in. A refused person sees "new accounts are not open" and nothing is created. In `cloud` mode the default is `open`. |
| `AUTH_SIGNUP_ALLOWLIST` | With `allowlist`: comma-separated e-mails or `@domains`, for example `ana@company.com,@company.com`. A domain entry matches only that exact domain, not its subdomains. |
| `OPS_ALERT_EMAILS` | Comma-separated e-mails of the operator. Every minute the worker tests the connection to the government NFS-e hosts and e-mails these addresses when the servers cannot reach them (and again when it is back). Empty = nobody is e-mailed. Turn the test off with `PORTAL_PROBE_ENABLED=false`. |
| `MONITOR_ENABLED` | `false` by default. When `true`, every hour (minute 15) the worker looks for business problems: Pix not released, plan out of date, failing webhooks or integrations, notes stuck or rejected, a stalled emission queue and certificates about to expire (billing checks run only when billing is on, so never in `self_hosted`). Every open problem is stored and shown on the admin health screen. Urgent ones are e-mailed as soon as they open and again as resolved when they go away. Expiring certificates and integration sales needing attention can wait: they go in a single daily digest, at the first run from 9h (America/Sao_Paulo), each problem only once and with no resolved e-mail. |
| `MONITOR_REPEAT_HOURS` | Urgent problems only: hours until a still open one is e-mailed again. `0` (default) = never repeat. |
| `MONITOR_ALERT_EMAILS` | Comma-separated e-mails that receive the watchdog alerts, through the configured e-mail transport. Empty = problems are only stored (nobody is e-mailed). |
| `MONITOR_PIX_PENDING_MINUTES` / `MONITOR_STUCK_INVOICE_MINUTES` / `MONITOR_QUEUE_STALE_MINUTES` | Minutes before a pending Pix (default `60`), a note in review or retry (default `60`) or a note still queued (default `30`) is reported. |
| `MONITOR_REJECTION_RATE_PERCENT` / `MONITOR_REJECTION_MIN_INVOICES` | Reports when more than this percentage (default `30`) of the notes decided in the last hour were rejected, only with at least this many notes (default `5`). |
| `MONITOR_CERT_EXPIRY_DAYS` | Reports certificates in use that expire within this many days (default `15`). |
| `MONITOR_FAIR_USE_NOTES` | Cloud only: reports an account on an unlimited plan that passes this many live notes in a period (default `10000`). It never blocks anyone. |
| `SENTRY_CRON_MONITOR_SLUG` | Empty by default (no heartbeat). With Sentry on (`SENTRY_ENABLED=true` and `SENTRY_DSN`), the hourly billing job sends a Sentry Cron Monitor check-in under this slug; Sentry creates the monitor on the first check-in and alerts when it stops arriving (worker down or stuck). The billing job does not run in `self_hosted`, so there it has no effect. |
| `FISCAL_HTTPS_PROXY` | Optional backup route to the government: an HTTP CONNECT proxy (`http://user:pass@host:port`) running **outside** your host. It is used only while the connection monitor reports that your network cannot reach the government (`gov_unreachable_from_us`); otherwise calls go direct. mTLS stays end to end and only an exact allowlist of NFS-e/SEFAZ hosts can use it. The operator is e-mailed when it switches. Setup: `docs/fiscal/runbooks/proxy-governo.md`; proxy script: `scripts/gov-proxy/gov-proxy.mjs`. |
| `FISCAL_IBSCBS_UNAVAILABLE_MODE` | `block` (default, recommended): an NFS-e that needs IBS/CBS is refused when the tax calculator cannot supply it. `warn` lets the NFS-e go out without IBS/CBS with a warning, but only when `RTC_CALCULATOR_URL` is **not** configured **and** the competence date is on or before 2026-12-31 (tolerance of the national system); from 2027-01-01 `warn` has no effect. Keep the calculator on: leave `RTC_CALCULATOR_URL` set (the compose stack already runs it) and, if you set `RTC_EXPECTED_VERSION`, make it equal to `deploy/rtc-pinned-version.txt`. |
| `FISCAL_SIMPLES_IBSCBS_DECLARATION` | `off` (default): Simples Nacional and MEI issue without the IBSCBS group, as before. `simples`: from 2027-03-01 the Simples ME/EPP DPS declares the IBSCBS group (CST, class code, operation indicator; no amounts, since IBS/CBS are paid in the DAS) as required by [Ato Conjunto RFB/CGIBS nº 27/2026](https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf) (Simples without the regular IBS/CBS regime). `simples-mei`: the MEI declares too, although it is not required to (Resolução CGSN 140/2018, art. 106, § 1º, V, as per Resolução CGSN 190/2026, exempts the MEI). The service profile must carry NBS, CST, class code and operation indicator. |
| `STRIPE_SECRET_KEY` | Only in `cloud` mode: Stripe secret key. |
| `STRIPE_PLATFORM_WEBHOOK_SECRET` | Only in `cloud` mode: signing secret for your Stripe webhook. |

The setup already generates PostgreSQL passwords, session/OTP signing secrets, and certificate encryption keys. Generated passwords use hexadecimal so they can be embedded safely in connection URLs.

### Social sign-in (optional)

The login screen offers Google and GitHub when the API has all three values of a provider: `<PROVIDER>_CLIENT_ID`, `<PROVIDER>_CLIENT_SECRET` and `<PROVIDER>_REDIRECT_URL`. Without them the buttons stay disabled and the email code still works.

The redirect URL goes through the dashboard, so the session cookie belongs to the dashboard origin. Register exactly this URL in the provider console:

| Provider | Redirect (callback) URL |
| --- | --- |
| Google | `https://<WEB_DOMAIN>/api/proxy/v1/auth/oauth/google/callback` |
| GitHub | `https://<WEB_DOMAIN>/api/proxy/v1/auth/oauth/github/callback` |

Only a verified provider email signs a user in or links an existing account.

### Fiscal environments: test, live and the DPS layout

A `corvo_test_` key and a `corvo_live_` key never see each other's data. Where each one emits is set by these variables (put them in `deploy/.env`; Compose passes the whole file to the api and the worker):

| Variable | Values (default first) | What it does |
| --- | --- | --- |
| `NFSE_TEST_PROVIDER` | `sefin`, `fake` | Where **test** NFS-e go. `sefin` is the recommended setting and the one Corvo cloud uses: the Sefin Produção Restrita (no fiscal value), signed with the company's A1 certificate, so a test company needs an active certificate (without it the API refuses the note before queueing). `fake`: an in-process simulation; nothing is sent to the Receita and no certificate is needed. |
| `NFSE_SEFIN_ENVIRONMENT` | `production`, `restricted` | Where **live** NFS-e go. `restricted` sends even live notes to the Produção Restrita (useful to validate a real certificate before going live). |
| `FISCAL_DPS_LAYOUT` | `rtc-v1.01`, `nt009-r1`, `auto` | XML layout of the DPS. The Produção Restrita rejects `rtc-v1.01` since 2026-12-01 (error `E1235`), so set it to `rtc-v1.01` only if you need the old layout. The default `auto` uses `nt009-r1` on the Produção Restrita and switches production at `FISCAL_NT009_CUTOVER_AT` (default 2026-12-07). `nt009-r1` alone is accepted only with `NFSE_SEFIN_ENVIRONMENT=restricted`. |
| `FISCAL_NT009_CUTOVER_AT` | ISO-8601 with offset; default `2026-12-07T00:00:00-03:00` | With `auto`: the Produção Restrita (every test note) uses `nt009-r1`; production uses `rtc-v1.01` until this instant and `nt009-r1` from it on, decided by each note's `dhEmi`. |

Recommended for a self-hosted instance that emits test notes on the Sefin: `FISCAL_DPS_LAYOUT=auto` and a `FISCAL_NT009_CUTOVER_AT` you chose on purpose (keep it in the future while the production XSD of the NT 009 is not published; see [the readiness plan](docs/fiscal/nt-009-prontidao.md)). To roll back the layout without a deploy, set `FISCAL_DPS_LAYOUT=rtc-v1.01` or postpone the cutover and restart the api and the worker ([runbook](docs/fiscal/runbooks/dps-layout-unsupported.md)).

### NF-e and NFC-e

NF-e and NFC-e are open to every workspace in test (homologação), with nothing to release. `NFE_PRODUCTION_ENABLED=false` (the default) keeps production blocked; turn it on only when you are ready for live notes. `NFE_ENABLED` no longer exists. `NFE_TEST_PROVIDER` (`sefaz`, the default, sends test notes to the SEFAZ homologation; `fake` simulates them in-process) and `NFE_SEFAZ_TIMEOUT_MS` tune the homologation transport. Items use CSOSN 102, 101, 400 or 500; the credit of CSOSN 101 and the approximate taxes (`vTotTrib`, from the IBPT table, which may be unavailable) are calculated by Corvo. Compose passes `NFE_PRODUCTION_ENABLED` to the api, the worker and the web (the web reads it at runtime, no rebuild).

#### IBPT tables (`vTotTrib`)

The approximate taxes of the note come from the IBPT "De Olho no Imposto" rates of the issuer's state. The simplest way is the official API: create a free account at https://deolhonoimposto.ibpt.org.br, then set `IBPT_API_TOKEN` (the token) and `IBPT_CNPJ` (the 14 digits of the CNPJ registered there) on the api and the worker. Corvo then fetches the rate of each NCM by itself on the first note that uses it, keeps it in the database (table `ibpt_rates`) and the worker refreshes, once a day, the rates that expire within 7 days. Nobody downloads CSVs, and the local files below become optional (when a valid file has the NCM, it is used first). Without both variables nothing changes: only the files are read. If the API fails (timeout, invalid token) the note still goes out, with the same warnings as before.

Without the API, the tables come from files. The image carries no table by default: without it the note goes out without `vTotTrib` and the answer warns `IBPT_TABLE_UNAVAILABLE` (the API also logs `No IBPT table in ...` at startup, and the build prints a notice that vTotTrib then depends on `IBPT_API_TOKEN` and `IBPT_CNPJ`). Tables are valid for about six months (`IBPT_TABLE_EXPIRED` after that).

1. Register for free at https://deolhonoimposto.ibpt.org.br and download the CSV of each state you issue from (`TabelaIBPTaxSP26.2.A.csv`).
2. Run `node scripts/update-ibpt.mjs <csv> [<csv> ...]`. It writes `ibpt-<UF>.json.gz` into `api/src/modules/nfe/infra/ibpt/data`; the build copies them to the image.
3. Commit the files and deploy. Or, without a rebuild, mount a folder with the same files and set `IBPT_DATA_DIR` to it.
4. `node scripts/check-ibpt-tables.mjs` lists the versioned tables and fails when one is missing or expires within 30 days; the `ibpt-tables` workflow runs it weekly and opens an issue.

**API mode and the weekly check.** The lookup order never changes: valid local file, then the database cache, then the API, and last the expired rate (warning `IBPT_TABLE_EXPIRED`); with no source at all the note goes out without `vTotTrib`, never with an estimate. A repository whose deployment gets the rates from the API has no local files by design, so the "missing table" alert would be false. Declare that with a GitHub Actions **variable** (Settings > Secrets and variables > Actions > Variables; not a secret, it holds no credential): `IBPT_SOURCE_MODE=api`. With it, `ibpt-tables` no longer opens issues for missing, expiring or expired local files (the code skips an expired file and asks the cache and the API anyway). Without the variable, or with any other value, the file mode above applies unchanged. The script also accepts `--mode api|file`. The tokens stay on the server (`IBPT_API_TOKEN`, `IBPT_CNPJ`); the workflow never needs them.

In API mode the health of the source is watched at runtime, in the api and worker logs (no token or CNPJ in them): a `warn` from `IbptApproximateTaxesStep` when a note got no rate or an expired one (at most once per 10 minutes per kind and UF), and a `warn` from `NfeIbptRefreshScheduler` when the daily refresh ends with expired or soon-to-expire cached rates (credentials refused, API down). The build prints a neutral notice when the image has no local table: with the API configured nothing needs to be done.

### Worker settings

Worker settings are optional and already have defaults, all listed in `deploy/.env.example`: `DATA_RETENTION_ENABLED` (daily purge of old outbox rows, webhook deliveries, platform notices and test-environment invoices; `false` only counts and logs), `TEST_INVOICE_RETENTION_DAYS` (days a finished test invoice is kept before the purge deletes it with its files; default 30), `TEST_QUEUE_CONCURRENCY`, `GOV_RATE_LIMIT_*` and `OUTBOX_*`/`WEBHOOK_RETRY_INTERVAL_MS`. After updating an existing server, clean old Redis jobs once with the commands in [deploy/README.md](deploy/README.md#data-cleanup).

### Other optional settings

Optional settings include `STRIPE_PORTAL_CONFIGURATION_ID` (cloud mode only), Turnstile credentials for endpoints that use it, Sentry, and OpenTelemetry. Keep `TURNSTILE_DEVELOPMENT_BYPASS_ENABLED=false` in production. The email-code login uses Turnstile only with `TURNSTILE_LOGIN_ENABLED=true` (off by default), which needs `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and the login page's hostname in `TURNSTILE_ALLOWED_HOSTNAMES`.

```bash
node scripts/check-deploy-env.mjs
docker compose --env-file deploy/.env -f deploy/docker-compose.yml config --quiet
docker compose --env-file deploy/.env -f deploy/docker-compose.yml \
  up -d --build --wait --wait-timeout 180
```

The preflight reports missing variable names without printing secret values. With Yarn, use `yarn deploy:config` and `yarn deploy:up`.

**Deleting a workspace or an account.** In Settings, the owner of a workspace can delete it, and anyone can delete their own account. It becomes read-only at once and the worker erases it, with its files, `ACCOUNT_DELETION_DAYS` days later (default 30). The request is confirmed by an e-mailed code, so e-mail delivery must work. The legal texts in the web app state 30 days: keep them in line if you change it.

### Network and storage

PostgreSQL and Redis stay inside the Compose network. The API and worker use a restricted runtime database role, separate from the schema owner used by migrations.

Production uses an external S3 bucket. The endpoint must also be reachable by clients receiving signed download URLs. The local S3 is only defined in the local override.

### HTTPS with another hosting proxy

Route the frontend domain to service `web`, internal port `3000`, and the API domain to service `api`, internal port `3000`. Enable HTTPS in your hosting platform. The worker does not need a public domain.

The frontend reaches the backend internally through `http://api:3000` (plain Compose) or, with Dokploy, through the unique network name `http://corvo-nfse-api:3000`, so another app on the shared `dokploy-network` that also has a service called `api` can never receive the web's cookies and proxy secret. Dokploy needs `PROXY_SHARED_SECRET` set; `check-deploy-env` refuses to continue without it. Browser requests go through the frontend's same-origin API proxy. `APP_ORIGIN` must match the public browser origin exactly so mutations pass the origin check and secure session cookies work.

### Government portal pause and certificates

The shared pause (circuit breaker) for the government portal opens only when failures come from at least `NFSE_PORTAL_BREAKER_MIN_TENANTS` different accounts (default `2`), so one account with a bad certificate cannot stop everybody. If you run Corvo for a single account, set it to `1`. Certificate upload only accepts A1 certificates issued by an ICP-Brasil authority.

### Dokploy

Dokploy already uses ports 80, 443 and 3000, so use `deploy/docker-compose.dokploy.yml`: it has no Caddy and publishes no ports. `WEB_DOMAIN`, `API_DOMAIN` and the `*_PORT` / `*_BIND_ADDRESS` variables are not needed.

1. Create a Docker Compose application from this repository (provider Git, Compose type Docker Compose).
2. Set Compose Path to `./deploy/docker-compose.dokploy.yml`.
3. In Environment, paste the contents of your `deploy/.env` (`node scripts/setup-env.mjs`). Set `APP_ORIGIN=https://<web domain>` and `PUBLIC_API_URL=https://<api domain>`.
4. In Domains, add the web domain with service `web`, port `3000`, HTTPS on (Let's Encrypt), and the API domain with service `api`, port `3000`, HTTPS on.
5. Point both DNS records at the server and click Deploy.

Dokploy writes the Environment tab to a `.env` next to the compose file, and the compose file reads it for both `${VAR}` substitution and the containers. If the deploy fails with "Configure APP_ORIGIN" (or similar), that `.env` was not found: check the deploy log for the folder Dokploy used.

### HTTPS on a VPS with Caddy

For a VPS without an existing proxy, configure `WEB_DOMAIN` and `API_DOMAIN` to match your public origins. Point their DNS records at your server and allow ports 80 and 443. Then enable the optional `proxy` profile:

```bash
node scripts/check-deploy-env.mjs --proxy
docker compose --env-file deploy/.env -f deploy/docker-compose.yml \
  --profile proxy up -d --build --wait --wait-timeout 180
```

`deploy/Caddyfile` routes each domain to its application. Caddy obtains and renews TLS certificates and redirects HTTP to HTTPS. Certificate data is stored in persistent volumes. See [Caddy's automatic HTTPS requirements](https://caddyserver.com/docs/automatic-https).

### Visitor IP and rate limits

The web app sends the visitor's IP to the API together with `PROXY_SHARED_SECRET`; the API only believes it when the secret matches (`setup-env` generates it). Without the secret, every visitor shares one rate-limit bucket. `TRUST_CF_CONNECTING_IP` stays `false` unless Cloudflare is the only way to reach your server (firewall the origin to Cloudflare ranges first), because otherwise anyone can forge that header.

### External integrations

Email login codes and invoice e-mails use your email provider. Invoice e-mails carry a permanent download link served by your API domain (`PUBLIC_API_URL`, path `/d/<token>`), not attachments, so that address must be reachable by the people who receive the notes. Billing exists only in `cloud` mode: it uses your Stripe account and its webhook endpoint is `/v1/webhooks/stripe` on your public API domain; in `self_hosted` mode they answer `404 BILLING_DISABLED`. Sales and payment platforms (Stripe, AbacatePay, Woovi, PushinPay, Hotmart, Kiwify) are connected by each user in the dashboard and send their webhooks to your public API domain. WhatsApp/Meta credentials are not required to start the NFS-e application.

## Using the SDKs and the CLI with your instance

The official SDKs and the `corvo` CLI call `https://api.corvo.tech` by default. To use them with your own server, change the base URL and use an API key from your own dashboard (**API keys**; `corvo_test_...` for test, `corvo_live_...` for live).

The base URL is your API domain **without `/v1`** (the SDKs add `/v1` themselves): for example `https://api.yourdomain.com`, or `http://localhost:3000` on the local stack. Plain `http://` is accepted only for localhost and private addresses.

Every SDK reads two environment variables, so this works in any language:

```bash
export CORVO_BASE_URL=https://api.yourdomain.com
export CORVO_API_KEY=corvo_test_your_key
```

You can also set the base URL in code:

| Language | Install | Set the base URL | Repository |
| --- | --- | --- | --- |
| Node.js | `npm install corvo-nfse-node` | `baseUrl` option or `CORVO_BASE_URL` | [corvo-nfse-node](https://github.com/corvo-technology/corvo-nfse-node) |
| Python | `pip install corvo-nfse` | `base_url=` argument or `CORVO_BASE_URL` | [corvo-nfse-python](https://github.com/corvo-technology/corvo-nfse-python) |
| Go | `go get github.com/corvo-technology/corvo-nfse-go` | `BaseURL` in `Options` or `CORVO_BASE_URL` | [corvo-nfse-go](https://github.com/corvo-technology/corvo-nfse-go) |
| PHP | `composer require corvo-technology/corvo-nfse` | `'base_url'` option or `CORVO_BASE_URL` | [corvo-nfse-php](https://github.com/corvo-technology/corvo-nfse-php) |
| Ruby | `gem install corvo-nfse` | `base_url:` argument or `CORVO_BASE_URL` | [corvo-nfse-ruby](https://github.com/corvo-technology/corvo-nfse-ruby) |
| Rust | `cargo add corvo-nfse` | `.base_url(...)` or `CORVO_BASE_URL` | [corvo-nfse-rust](https://github.com/corvo-technology/corvo-nfse-rust) |
| Java | Maven `tech.corvo:corvo-nfse` | `.baseUrl(...)` or `CORVO_BASE_URL` | [corvo-nfse-java](https://github.com/corvo-technology/corvo-nfse-java) |
| Elixir | `{:corvo_nfse, "~> 0.3.0"}` (Hex) | `:base_url` option or `CORVO_BASE_URL` | [corvo-nfse-elixir](https://github.com/corvo-technology/corvo-nfse-elixir) |
| .NET | `dotnet add package Corvo.Nfse` | `BaseUrl` option or `CORVO_BASE_URL` | [corvo-nfse-dotnet](https://github.com/corvo-technology/corvo-nfse-dotnet) |

### CLI

```bash
npm install -g corvo-nfse-node

# one-off, with flags
corvo --base-url https://api.yourdomain.com --api-key corvo_test_your_key <command>

# or with environment variables
export CORVO_BASE_URL=https://api.yourdomain.com
export CORVO_API_KEY=corvo_test_your_key

# or save them once in ~/.config/corvo/config.json
corvo config set baseUrl https://api.yourdomain.com
corvo config set apiKey corvo_test_your_key
```

Precedence: flags, then environment variables, then the saved file. Run `corvo --help` to see the commands.

The SDKs are being updated to contract 0.4.0. NF-e and NFC-e support arrives with contract 0.4.0.

## Migrations and updates

On initial startup, the `migrations` service runs once, applies database migrations, and prepares the runtime role and permissions. API and worker wait for it to finish successfully. Migrations do not run inside either application's startup command.

Before updating, back up PostgreSQL, your S3 documents, and the encryption keys. Apply a new version from the repository root:

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml build
docker compose --env-file deploy/.env -f deploy/docker-compose.yml stop api worker web
docker compose --env-file deploy/.env -f deploy/docker-compose.yml run --rm migrations
docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --wait
```

Include `--profile proxy` if you use Caddy. Editing the PostgreSQL password in an env file does not change the password stored in an existing database volume. `down` keeps volumes; `down -v` deletes them.

### Invoice cancellation release

This release adds NFS-e cancellation. The API now writes `invoice.cancel` outbox messages, and a worker from an older version has no handler for them (`No outbox handler`), which leaves the invoice stuck in `cancelling`. Always update and restart the worker before, or together with, the API; the update procedure above rebuilds and starts both from the same version.

The `AddInvoiceCancellation` migration cannot be rolled back while any invoice is `cancelling` or `cancelled`: the rollback fails with an error naming how many exist, because mapping them back to `authorized` would falsify their fiscal state. Resolve those invoices first, or restore from your backup.

## Troubleshooting

```bash
docker compose --env-file deploy/.env -f deploy/docker-compose.yml ps -a
docker compose --env-file deploy/.env -f deploy/docker-compose.yml logs --tail=100 migrations
docker compose --env-file deploy/.env -f deploy/docker-compose.yml logs --tail=100 api worker
```

A migrations job that exits with code `0` completed successfully. API liveness is `/v1/health/live`; readiness is `/v1/health/ready`. The worker exposes the same paths on internal port `3002`.

Storage readiness checks configuration rather than performing a bucket upload. Verify a document upload and download with your S3 credentials before using the instance for real invoices.
