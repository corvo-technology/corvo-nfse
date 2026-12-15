# Self-hosting Corvo NFS-e

Run Corvo on your own infrastructure with Docker Compose. Use the local stack to explore the application, then configure production with your domains and external services.

## Choose an environment

| Environment | Compose files | Env file | Document storage |
| --- | --- | --- | --- |
| Production | `deploy/docker-compose.yml` | `deploy/.env` | External S3 bucket |
| Production on Dokploy | `deploy/docker-compose.dokploy.yml` | `deploy/.env` (pasted in Dokploy) | External S3 bucket |
| Production on Floo | No Compose file; see [Floo](#floo) | `deploy/.env` values copied into Floo secrets/env | External S3 bucket |
| Local testing | Main file + `deploy/docker-compose.local.yml` | `deploy/.env.local` | LocalStack |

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

The stack includes web, API, worker, a migrations job, PostgreSQL, Redis, and LocalStack. LocalStack creates the `corvo-nfse` bucket automatically. Its endpoint is `http://s3.localhost.localstack.cloud:4566`; the Compose network provides that hostname as an alias, and it resolves to localhost from the host.

### Email and billing

Local services can start with the generated configuration. To send login codes and invoice emails, configure a transport in `deploy/.env.local` for local testing or `deploy/.env` for production. Use a sender authorized by your provider.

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
| `EMAIL_PROVIDER` / `EMAIL_FROM` | Choose a transport and its authorized sender in [Email and billing](#email-and-billing). |
| `DEPLOYMENT_MODE` | `self_hosted` (written by setup) turns billing, credits and plan limits off, so `STRIPE_*` is not needed. `cloud` is the paid service; going back to `cloud` is not supported. |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated, lowercase e-mails that become platform admins; empty = nobody. The e-mail must be verified. In self-hosted mode the credit grant does not exist. |
| `AUTH_SIGNUP_MODE` | Who can create a **new** account: `closed` (default when self-hosted: only `PLATFORM_ADMIN_EMAILS` and e-mails with an open invitation **sent by a platform admin**; an invitation sent by any other member only works for people who already have an account), `allowlist` (also the e-mails or `@domains` in `AUTH_SIGNUP_ALLOWLIST`) or `open` (anyone who proves an e-mail, by code or Google/GitHub). People who already have an account always sign in. A refused person sees "new accounts are not open" and nothing is created. In `cloud` mode the default is `open`. |
| `AUTH_SIGNUP_ALLOWLIST` | With `allowlist`: comma-separated e-mails or `@domains`, for example `ana@company.com,@company.com`. A domain entry matches only that exact domain, not its subdomains. |
| `OPS_ALERT_EMAILS` | Comma-separated e-mails of the operator. Every minute the worker tests the connection to the government NFS-e hosts and e-mails these addresses when the servers cannot reach them (and again when it is back). Empty = nobody is e-mailed. Turn the test off with `PORTAL_PROBE_ENABLED=false`. |
| `MONITOR_ENABLED` | `false` by default. When `true`, every hour (minute 15) the worker looks for business problems: Pix not released, plan out of date, failing webhooks or integrations, notes stuck or rejected, a stalled emission queue and certificates about to expire (billing checks run only when billing is on, so never in `self_hosted`). Each open problem is stored and e-mailed once, repeated after `MONITOR_REPEAT_HOURS` (default `6`), and e-mailed again as resolved when it goes away. |
| `MONITOR_ALERT_EMAILS` | Comma-separated e-mails that receive the watchdog alerts, through the configured e-mail transport. Empty = problems are only stored (nobody is e-mailed). |
| `MONITOR_PIX_PENDING_MINUTES` / `MONITOR_STUCK_INVOICE_MINUTES` / `MONITOR_QUEUE_STALE_MINUTES` | Minutes before a pending Pix (default `60`), a note in review or retry (default `60`) or a note still queued (default `30`) is reported. |
| `MONITOR_REJECTION_RATE_PERCENT` / `MONITOR_REJECTION_MIN_INVOICES` | Reports when more than this percentage (default `30`) of the notes decided in the last hour were rejected, only with at least this many notes (default `5`). |
| `MONITOR_CERT_EXPIRY_DAYS` | Reports certificates in use that expire within this many days (default `15`). |
| `SENTRY_CRON_MONITOR_SLUG` | Empty by default (no heartbeat). With Sentry on (`SENTRY_ENABLED=true` and `SENTRY_DSN`), the hourly billing job sends a Sentry Cron Monitor check-in under this slug; Sentry creates the monitor on the first check-in and alerts when it stops arriving (worker down or stuck). The billing job does not run in `self_hosted`, so there it has no effect. |
| `FISCAL_HTTPS_PROXY` | Optional backup route to the government: an HTTP CONNECT proxy (`http://user:pass@host:port`) running **outside** your host. It is used only while the connection monitor reports that your network cannot reach the government (`gov_unreachable_from_us`); otherwise calls go direct. mTLS stays end to end and only an exact allowlist of NFS-e/SEFAZ hosts can use it. The operator is e-mailed when it switches. Setup: `docs/fiscal/runbooks/proxy-governo.md`; proxy script: `scripts/gov-proxy/gov-proxy.mjs`. |
| `FISCAL_IBSCBS_UNAVAILABLE_MODE` | `block` (default, recommended): an NFS-e that needs IBS/CBS is refused when the tax calculator cannot supply it. `warn` lets the NFS-e go out without IBS/CBS with a warning, but only when `RTC_CALCULATOR_URL` is **not** configured **and** the competence date is on or before 2026-12-31 (tolerance of the national system); from 2027-01-01 `warn` has no effect. Keep the calculator on: leave `RTC_CALCULATOR_URL` set (the compose stack already runs it) and, if you set `RTC_EXPECTED_VERSION`, make it equal to `deploy/rtc-pinned-version.txt`. |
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

### Worker settings

Worker settings are optional and already have defaults, all listed in `deploy/.env.example`: `DATA_RETENTION_ENABLED` (daily purge of old outbox rows, webhook deliveries, platform notices and test-environment invoices; `false` only counts and logs), `TEST_INVOICE_RETENTION_DAYS` (days a finished test invoice is kept before the purge deletes it with its files; default 30), `TEST_QUEUE_CONCURRENCY`, `GOV_RATE_LIMIT_*` and `OUTBOX_*`/`WEBHOOK_RETRY_INTERVAL_MS`. After updating an existing server, clean old Redis jobs once with the commands in [deploy/README.md](deploy/README.md#data-cleanup).

### Other optional settings

Optional settings include `STRIPE_PORTAL_CONFIGURATION_ID` (cloud mode only), Turnstile credentials for endpoints that use it, Sentry, and OpenTelemetry. Keep `TURNSTILE_DEVELOPMENT_BYPASS_ENABLED=false` in production. The current email-code login does not use Turnstile.

```bash
node scripts/check-deploy-env.mjs
docker compose --env-file deploy/.env -f deploy/docker-compose.yml config --quiet
docker compose --env-file deploy/.env -f deploy/docker-compose.yml \
  up -d --build --wait --wait-timeout 180
```

The preflight reports missing variable names without printing secret values. With Yarn, use `yarn deploy:config` and `yarn deploy:up`.

### Network and storage

PostgreSQL and Redis stay inside the Compose network. The API and worker use a restricted runtime database role, separate from the schema owner used by migrations.

Production uses an external S3 bucket. The endpoint must also be reachable by clients receiving signed download URLs. LocalStack is only defined in the local override.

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

### Floo

[Floo](https://getfloo.com) is a managed platform your agent deploys to and operates through its remote MCP server (`https://api.getfloo.com/mcp`, Streamable HTTP, OAuth or `Authorization: Bearer` with your Floo API key, for example in a `FLOO_KEY` environment variable; see the [Floo MCP docs](https://getfloo.com/docs/guides/mcp)). It provides hosting, managed Postgres, secrets/env, and logs, so there is no Compose file and no server to patch. Unlike the Dokploy variant, Floo does not run `docker-compose.dokploy.yml` for you: each Corvo service is deployed as its own Floo app from the existing Dockerfiles, and the pieces Floo does not replace stay external, exactly as the production stack already expects for S3.

| Corvo service | On Floo |
| --- | --- |
| `web` (`deploy/Dockerfile.web`) | Public Floo app; build with `NEXT_PUBLIC_API_URL=/api/proxy/v1` (see [Web build variables](deploy/README.md#web-build-variables)) |
| `api` (`deploy/Dockerfile.api`) | Public Floo app on its own domain, internal port `3000` |
| `worker` (same image as `api`) | Separate Floo app with `CORVO_RUNTIME_ROLE=worker`; no public domain. It is a long-running queue worker, not a scheduled job |
| `migrations` (same image as `api`) | One-off run of `node scripts/deploy-migrate.mjs` before starting or updating `api` and `worker` |
| PostgreSQL | Floo managed Postgres; keep `DB_SCHEMA=corvo` and the separate runtime role (below) |
| Redis | External: set `REDIS_URL` to a Redis you run or buy elsewhere; the queues need `noeviction` and persistence, as in the Compose files |
| Document storage | External S3 bucket, as in production: Corvo speaks the S3 API (`STORAGE_S3_*`) and clients open signed URLs, so the endpoint must be reachable by them |
| `rtc-calculator` (`deploy/Dockerfile.rtc`) | Its own private Floo app, or an external host; point `RTC_CALCULATOR_URL` at it and keep it off the public internet |

1. Generate `deploy/.env` with `node scripts/setup-env.mjs`, fill in the production settings above (domains, S3, email), and copy the values into Floo as secrets/env for the `api` and `worker` apps. Do not commit the file. `WEB_DOMAIN`, `API_DOMAIN` and the `*_PORT` / `*_BIND_ADDRESS` variables are not needed; set `APP_ORIGIN=https://<web domain>` and `PUBLIC_API_URL=https://<api domain>` to the domains Floo routes to `web` and `api`, with HTTPS on.
2. Provision Floo managed Postgres and set `MIGRATION_DATABASE_URL` to the owner connection for the one-off migrations run, plus `POSTGRES_RUNTIME_PASSWORD`. The migrations job creates the restricted runtime role; afterwards set `DATABASE_URL` on `api` and `worker` to that runtime role, never to the owner, mirroring the Compose wiring.
3. Deploy `api` and `worker` from `deploy/Dockerfile.api` with the same env, adding `CORVO_RUNTIME_ROLE=worker`, `WORKER_PORT=3002` and `DB_APPLICATION_NAME=corvo-worker` to the worker only, plus `REDIS_URL`, `RTC_CALCULATOR_URL`, and `PROXY_SHARED_SECRET` (required here, as on Dokploy, so the API can trust the visitor IP the web app forwards).
4. Deploy `web` from `deploy/Dockerfile.web` with `API_BASE_URL` set to the API app's address, `APP_ORIGIN`, `SITE_ACCESS_MODE=open`, `NFE_PRODUCTION_ENABLED`, and the same `PROXY_SHARED_SECRET`.
5. Verify before issuing anything real: `GET /v1/health/ready` on the API domain, sign in with an e-mail code, upload and download a document through the S3 bucket, and run a full homologação (test) emission so the worker, Redis, RTC calculator, and government portal path are all exercised. Keep `NFE_PRODUCTION_ENABLED=false` until that passes.

Back up the Floo Postgres database, your S3 documents, and the encryption keys from `deploy/.env` before updates, and update `api` and `worker` together from the same version, as in [Migrations and updates](#migrations-and-updates).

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
