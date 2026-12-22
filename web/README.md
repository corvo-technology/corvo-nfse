# Corvo NFS-e — Web

<p>
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000000" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61dafb" />
  <img alt="License: AGPL-3.0-only" src="https://img.shields.io/badge/license-AGPL--3.0--only-blue" />
</p>

The Corvo website, API reference and dashboard. Part of the [Corvo monorepo](../README.md); the backend is in [`api/`](../api/README.md).

## 📑 Contents

- [🧱 Stack](#-stack)
- [🗺️ What is here](#-what-is-here)
- [🚀 Quick start](#-quick-start)
- [⌨️ Commands](#-commands)
- [🔧 Configuration](#-configuration)
- [🗂️ Code layout](#-code-layout)
- [📚 Documentation content](#-documentation-content)
- [🔎 SEO](#-seo)
- [🧪 Testing](#-testing)
- [🐳 Docker](#-docker)
- [☁️ Cloudflare Workers](#️-cloudflare-workers)

## 🧱 Stack

Next.js 16 (App Router) with React 19, Tailwind CSS 4, `next-intl` for English and Portuguese, Vitest and Playwright.

## 🗺️ What is here

| Area | Route | Notes |
| --- | --- | --- |
| 🌐 Website | `/en`, `/pt` | Landing page with pricing, plus terms, privacy and DPA. |
| 📚 API reference | `/en/docs`, `/pt/docs` | Written as typed content in `lib/docs`. Also served as `/llms.txt` and `/llms-full.txt`. |
| 📊 Dashboard | `/app` | Companies, certificates, invoices, billing, webhooks, API keys, members, AI agents and settings. |
| 🔐 Sign in | `/login` | Email code. |
| 🤖 Agent approval | `/mcp/authorize` | Login and consent screen for AI agents connecting through MCP. |
| 🔁 API proxy | `/api/proxy/v1/*` | Same-origin proxy to the backend (see below). |

## 🚀 Quick start

From the repository root, `yarn setup` installs both applications. Create `web/.env.local` from [.env.example](.env.example). With the backend running (see [`api/README.md`](../api/README.md#-quick-start)):

```bash
yarn dev:web     # http://localhost:4000
```

To run everything in Docker instead, follow the [root README](../README.md#início-rápido).

## ⌨️ Commands

Run inside `web/`, or use the root commands:

| Command | Action |
| --- | --- |
| `yarn dev` | Development server on port 4000. |
| `yarn build` / `yarn start` | Production build and server (port 4000). |
| `yarn lint` | ESLint. |
| `yarn typecheck` | TypeScript check. |
| `yarn test` | Vitest unit and component tests. |
| `yarn test:e2e` | Playwright against a production build on port 4100, with mocked API responses. |

The standalone Docker container listens on port `3000` internally, mapped to host port `4000` in the local stack.

## 🔧 Configuration

Copy [.env.example](.env.example) to `.env.local` for development outside Docker.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Browser API base. Keep `/api/proxy/v1`. |
| `API_BASE_URL` | Server-only upstream origin, without `/v1`. |
| `APP_ORIGIN` | Exact browser origin, checked on mutations. Required over HTTPS in production. |
| `SITE_ACCESS_MODE` | `open` enables login and dashboard; `coming-soon` keeps the site in prelaunch mode. |
| `NEXT_PUBLIC_MCP_URL` | Optional. Address shown to users for the MCP server (defaults to `https://api.corvo.tech/mcp`). |
| `SUPPORT_WHATSAPP_NUMBER` | Optional, read at runtime. Digits with country code (e.g. `5551999999999`). Shows the "Precisa de ajuda?" WhatsApp button in the dashboard. |
| `SUPPORT_WHATSAPP_MESSAGE` | Optional. Prefilled WhatsApp text (default: "Olá! Preciso de ajuda com a Corvo."). |
| `SUPPORT_EMAIL` | Optional. Support e-mail, shown in the Ajuda menu. |
| `COMMUNITY_WHATSAPP_URL` | Optional. Group invite, `https://chat.whatsapp.com/...` or `https://wa.me/...`. |
| `SUPPORT_AVATAR_URL` | Optional. `https://` image shown on the help button. |
| `NFE_PRODUCTION_ENABLED` | Optional, read at runtime. Same switch as the api; only changes the NF-e/NFC-e availability text on the site. |
| `NEXT_PUBLIC_GA_ID` | Optional analytics, only after consent; never on login or dashboard. |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` / `NEXT_PUBLIC_POSTHOG_HOST` | Optional PostHog browser analytics (build time). |
| `POSTHOG_API_KEY` / `POSTHOG_PROJECT_ID` | Optional, build time only: source-map upload. Leave empty to skip. |

Browser requests go to `/api/proxy/v1`. The proxy forwards them to `API_BASE_URL`, passes only the session cookie and the CSRF header, and allows only the routes and methods listed in `app/api/proxy/[...path]/route.ts`. Production uses HTTPS so session cookies are secure.

> [!WARNING]
> Integration API keys belong in external clients, never in browser code.

## 🗂️ Code layout

```text
app/[locale]/    website, legal pages and the API reference (en, pt)
app/app/         dashboard (companies, invoices, billing, webhooks, agents, ...)
app/mcp/         agent approval screen
app/api/proxy/   same-origin proxy to the backend
components/      landing, dashboard, docs, legal, SEO and UI primitives
lib/             API client (api.ts), auth, docs content, SEO helpers
messages/        en.json and pt.json (UI text)
tests/           Vitest suites and Playwright specs (tests/e2e)
```

The dashboard is client-rendered and reads the session through the proxy. Keep fiscal rules in the backend and show its HTTP contract errors; do not duplicate them here.

## 📚 Documentation content

The API reference is typed content, not Markdown: `lib/docs/content/en.ts` and `pt.ts` implement `lib/docs/types.ts`, and `lib/docs/registry.ts` sets the page order. English and Portuguese must keep the same structure; `tests/docs-parity.test.ts` enforces it. Adding a page means adding its slug to the types and the registry, and its content to both languages. `lib/docs/to-markdown.ts` renders the same content for `/llms-full.txt`.

## 🔎 SEO

Per-page metadata (canonical, hreflang, Open Graph, Twitter) comes from `lib/seo.ts`. Structured data is rendered with `components/seo/json-ld.tsx`. `app/sitemap.ts` and `app/robots.ts` list every public page in both languages; the dashboard, login and agent approval screens are sent with `noindex`. The share image is `public/og-corvo-1200x630.png`.

## 🧪 Testing

Vitest covers the API client, the proxy, authentication, documentation content, SEO helpers and forms. Playwright runs the dashboard against mocked API responses. Neither verifies real issuance or payments.

## 🐳 Docker

Run from the repository root:

```bash
docker build -f deploy/Dockerfile.web -t corvo-web:local .
```

The image uses Next.js standalone output. See [SELF_HOSTING.md](../SELF_HOSTING.md) for the complete stack.

## ☁️ Cloudflare Workers

A second build path, for serving the website from Cloudflare so the public pages stay up when the backend is down. It uses [vinext](https://github.com/cloudflare/vinext). The Docker image above does not change. Login and the dashboard still need the API.

| Command | Action |
| --- | --- |
| `yarn build:cloudflare` | Builds the Worker into `.cloudflare/output` (works with the API down). |
| `yarn preview:cloudflare` | Runs the build on `workerd`, port 8787. |
| `yarn deploy:cloudflare` | Builds and deploys (needs `yarn cf auth login` or `CLOUDFLARE_API_TOKEN`). |

The Worker settings are in [cloudflare.config.ts](cloudflare.config.ts). It is published on `workers.dev` only: no route or custom domain.

**Variables.** `API_BASE_URL`, `APP_ORIGIN`, `NEXT_PUBLIC_API_URL` and `TRUST_CF_CONNECTING_IP` are in the config file.

- **Secret:** `PROXY_SHARED_SECRET`, same value as the API. Set it on the Worker (dashboard: Settings, Variables and Secrets), never in the repository. Without it the API sees all visitors as one address.
- **Optional, same meaning as above:** `SITE_ACCESS_MODE`, `NFE_PRODUCTION_ENABLED`, `SUPPORT_*`, `COMMUNITY_WHATSAPP_URL`. Add the ones the current deployment uses to `env` in the config file (`bindings.text`).
- **Build time** (export before building): `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_META_PIXEL_ID`, `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN`, `NEXT_PUBLIC_POSTHOG_HOST`, `NEXT_PUBLIC_MCP_URL`, `NFE_PRODUCTION_ENABLED`.

**Testing on `workers.dev`.** `APP_ORIGIN` is checked on every change, so sign-in and dashboard actions answer 403 there unless `APP_ORIGIN` is set to the test address for the test. `preview:cloudflare` uses the variables of the config file, including the production `API_BASE_URL`.

**What differs from Docker.**

- Pages are prerendered at build and do not revalidate: new content needs a new deploy. The public roadmap is the exception and is rendered per request.
- Set `NFE_PRODUCTION_ENABLED` both on the Worker and at build. If they differ, the affected pages are rendered per request, which costs CPU.
- `/_next/image` returns the original file (no resizing).
- No source map upload to PostHog.
- The roadmap, `llms.txt`, `llms-full.txt`, the dashboard, login and `/api/proxy` run in the Worker on each request. The free plan's CPU limit (10 ms per request) is likely too low for them.
