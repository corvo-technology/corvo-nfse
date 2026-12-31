import { ABOUT_PATH } from "@/lib/about";
import { POSTS, postToMarkdown } from "@/lib/blog/registry";
import { blogUrl, postUrl } from "@/lib/blog/seo";
import { DOC_GROUPS, getDocsTree } from "@/lib/docs/registry";
import { sectionToMarkdown } from "@/lib/docs/to-markdown";
import { municipalitiesPage } from "@/lib/docs/municipalities-page";
import type { MunicipalityData } from "@/lib/nfse-municipalities";
import { faqMarkdown } from "@/lib/landing-faq";
import { FAQ_PATH, siteFaqMarkdown } from "@/lib/site-faq";
import { nfeProductionEnabled } from "@/lib/nfe-availability";
import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS, planNotes } from "@/lib/plans-catalog";
import { PRICING_PATH, brl } from "@/lib/pricing-page";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";
import { LIVE_INTEGRATIONS } from "@/lib/integrations-catalog";
import { fetchDeploymentConfig } from "@/lib/deployment-config";
import { IMPLEMENTATION_PATH } from "@/lib/implementation";
import { ROADMAP_PATH } from "@/lib/roadmap";
import { fetchPublicRoadmap, roadmapTitles } from "@/lib/roadmap-public";
import { SITE_COPY, SITE_URL, type SeoLocale, pageUrl } from "@/lib/seo";
import { REFERRAL_PATH } from "@/lib/referral-pages";

/**
 * llms.txt and llms-full.txt for both languages, generated from the docs
 * registry so the index never lists a page that does not exist.
 */

/** Product summary and quick facts (English, unchanged from the former public/llms.txt). */
const enTypes = (live: boolean) =>
  `Corvo covers NFS-e (services, on the national standard), NF-e (goods, model 55) and NFC-e (retail, model 65). All three use the same \`/v1/invoices\` routes, the same key and the same credit: send \`type: "nfe"\` or \`type: "nfce"\` (see the NF-e docs pages); a request without \`type\` is an NFS-e. ${
    live
      ? "NF-e and NFC-e issue in production, with tax value."
      : "NF-e and NFC-e run in test mode (homologação), with no fiscal value; production is switched off in this installation (it is turned on with `NFE_PRODUCTION_ENABLED=true`)."
  } They are for Simples Nacional and MEI companies, and Corvo calculates an estimate of their taxes (the Simples credit and the approximate value): you still send the CFOP, the NCM and the CSOSN of each item.`;

const ptTypes = (live: boolean) =>
  `A Corvo cobre NFS-e (serviços, no padrão nacional), NF-e (mercadorias, modelo 55) e NFC-e (varejo, modelo 65). As três usam as mesmas rotas \`/v1/invoices\`, a mesma chave e o mesmo crédito: envie \`type: "nfe"\` ou \`type: "nfce"\` (veja as páginas de NF-e da documentação); uma chamada sem \`type\` é NFS-e. ${
    live
      ? "A NF-e e a NFC-e emitem em produção, com valor fiscal."
      : "A NF-e e a NFC-e funcionam em teste (homologação), sem valor fiscal; a produção está desligada nesta instalação (liga-se com `NFE_PRODUCTION_ENABLED=true`)."
  } Valem para empresas do Simples Nacional e MEI, e a Corvo calcula uma estimativa dos impostos delas (crédito do Simples e valor aproximado): você continua informando o CFOP, o NCM e o CSOSN de cada item.`;

const enIntro = (live: boolean) => `# Corvo

> Corvo is a REST API and MCP server to issue Brazilian service invoices (NFS-e) on the national standard. It is built for developers, SaaS products, ERPs and AI agents that need to issue notes for MEI and Simples Nacional companies without learning the tax integration.

Corvo registers issuer companies, stores their A1 certificates, calculates taxes before issuing, issues the NFS-e asynchronously, tracks every status change and delivers XML and PDF by link, webhook or email. ${enTypes(live)}

## Quick facts

- API base URL: \`https://api.corvo.tech/v1\`. Authenticate with the \`X-API-Key\` header. Keys starting with \`corvo_test_\` use the test environment (no fiscal validity); keys starting with \`corvo_live_\` issue real invoices.
- MCP server (AI agents): \`https://api.corvo.tech/mcp\`. Claude Code, Cursor, Codex, VS Code, Windsurf and Claude Desktop connect with OAuth in the browser; the user picks the workspace and the environment (test or live) on the approval screen.
- MCP agent flow: \`cnpj_lookup\` → \`company_create\` → \`certificate_upload\` → \`company_fiscal_status\` → \`nfse_issue\` → \`credits_balance\` → \`credits_purchase\` → \`payment_status\` → keep issuing. The person always completes the payment (card or Pix).
- MCP \`certificate_upload\` (optional scope \`nfse:certificates\`): \`tax_id\`, \`pfx_base64\` (up to 50 KB), \`password\`. The password stays in the agent's vault; Corvo stores it encrypted and never returns it. In live, replacing the certificate a company already has first returns a preview to confirm.
- MCP \`credits_purchase\` (optional scope \`billing:purchase\`): \`units\` and \`method\` (\`pix\` or \`card\`); returns the Pix QR Code and copy-and-paste code or the card checkout link. Not available on self-hosted installs.
- MCP \`payment_status\` (scope \`billing:purchase\`): \`payment_id\` or \`session_id\`; returns pending, paid (with the new balance) or expired/cancelled.
- MCP \`nfse_review\` (scope \`nfse:write\`): \`invoice_id\` and \`action\` (\`retry\` or \`discard\`) for an invoice in \`manual_review\`. \`retry\` asks the portal about the same DPS and never issues a second NFS-e; \`discard\` rejects only if the portal confirms the DPS was never registered (the number is skipped). In live, both first return a preview to confirm, as do \`schedule_update\`, \`schedule_resume\`, \`schedule_cancel\`, the emissions and \`nfse_email_resend\` to a new address.
- MCP referrals, workspaces and team (optional scopes \`referral:read\`, \`referral:write\`, \`workspace:read\`, \`workspace:manage\`, offered only when the client asks and never granted by default): \`referral_summary\`, \`referral_list\`, \`referral_link_create\` (the person accepts the terms), \`referral_payout_code\`, \`referral_payout_request\` (e-mailed code plus preview and confirm), \`workspace_list\`, \`workspace_create\`, \`workspace_rename\`, \`team_list\`, \`team_invite\`, \`team_member_role_update\`, \`team_member_remove\`, \`team_invitation_cancel\`. Changes need preview and confirm, in test connections too.
- Tax regimes: MEI and Simples Nacional only.
- Issuance is asynchronous: \`POST /v1/invoices\` returns \`202\` and the result arrives by \`GET /v1/invoices/:id\` or by webhook. Send an \`Idempotency-Key\` header to retry safely.
- Find a note by your own reference (the \`externalId\` sent when issuing): \`GET /v1/invoices/external/{externalId}\` answers like \`GET /v1/invoices/:id\`, searching NFS-e, NF-e and NFC-e (\`404\` when none; \`409 ERROR_EXTERNAL_ID_AMBIGUOUS\` with \`details\` (one entry per match) when more than one has it, since it is not unique). \`GET /v1/invoices?externalId=...\` is the exact filter, for every \`type\`. MCP: \`nfse_list\` takes \`external_id\`, and \`nfse_get\` takes \`external_id\` instead of \`invoice_id\`.
- Corvo serves only MEI and Simples Nacional (\`taxRegime\` is \`MEI\` or \`Simples Nacional\`; other regimes return \`422 ERROR_TAX_REGIME_NOT_SUPPORTED\`) and does not generate the DAS. An ME/EPP (Simples Nacional) must send its effective Simples rate as \`simplesRate\` when the company is created (\`simplesIssRate\` is optional, for ISS withholding) and updates it with \`PATCH /v1/companies/:id\`; it is sent on every NFS-e as \`pTotTribSN\`. A MEI sends no rate.
- \`POST /v1/invoices/calculate\` shows the taxes (ISS, withholdings, IBS/CBS when they apply) without issuing, using no credit.
- Batch issuance: \`POST /v1/invoices/batches\` takes \`{ "invoices": [...] }\` with 1 to 50 items (each item has the body of \`POST /v1/invoices\` plus an optional \`idempotencyKey\`) for one company or several, and answers \`202\` with \`{ total, accepted, rejected, results }\`, one result per item in the order sent (\`index\`, \`status\` \`accepted\` or \`rejected\`, \`invoice\` or \`error\`). Valid items are saved together in one transaction; invalid items come back \`rejected\` and are not saved. Repeating a batch with the same item \`idempotencyKey\`s returns the saved invoices with \`replayed: true\`. MCP tool: \`nfse_issue_batch\`.
- Scheduled invoices: \`options.type: "SCHEDULE"\` with a future \`competenceDate\` (up to 30 days ahead).
- An NF-e can be scheduled or repeated too: \`type: "nfe"\` with \`options.type\` \`SCHEDULE\` or \`RECURRING\`; the whole NF-e is checked at creation and items and price stay as saved. A NFC-e cannot be scheduled (\`INVOICE_OPERATION_NOT_SUPPORTED\`).
- ISS base deduction: the optional \`deduction\` field (BRL) on \`POST /v1/invoices\` and \`POST /v1/invoices/calculate\` (and the MCP tools \`nfse_issue\` and \`nfse_calculate\`) is an amount the issuer declares to deduct from the ISS base, sent in the DPS as \`vDedRed/vDR\`. It must be greater than 0 and less than \`amount\` minus \`discount\` (\`0\` is the same as omitting it). The invoice is still issued for the full \`amount\`. The issuer is responsible for the declared value: Corvo does not check whether the deduction is allowed, and IBS/CBS and federal withholdings are not reduced by it.
- Cancellation: \`POST /v1/invoices/:id/cancel\` with a \`reason\` (\`issue_error\`, \`service_not_provided\` or \`other\`). A \`queued\` invoice is cancelled immediately (\`200\`); an \`authorized\` NFS-e returns \`202\` with status \`cancelling\` while the cancellation event is sent to the Sefin, and the result arrives by webhook (\`nfse.invoice.cancelled\` or \`nfse.invoice.cancellation_rejected\`). An invoice still being issued (\`processing\`) records the request and is cancelled as soon as it is authorized. A \`description\` of 15–255 characters is required for an issued NFS-e or one being issued. Cancelling an issued NFS-e does not refund the credit. An invoice that cannot be cancelled (\`retry_pending\`, \`reconciliation_required\`, \`manual_review\`, \`rejected\`, \`failed\`) returns \`409 ERROR_INVOICE_NOT_CANCELLABLE\`; repeating the request on a \`cancelling\` or \`cancelled\` invoice, or on one with a pending cancellation, returns its current state.
- Purchase order and notes: the optional \`purchaseOrder\` (up to 60 characters) and \`notes\` (up to 2,000) on \`POST /v1/invoices\` are printed on the invoice (DPS \`serv/infoCompl/xPed\` and \`xInfComp\`) and change no tax. Batches, schedules, spreadsheets (columns \`pedido\` and \`observacoes\`) and the MCP tools (\`purchase_order\`, \`notes\`) accept them too.
- Saved customers: after an invoice with a customer is accepted, Corvo keeps the CPF/CNPJ, the name and the email. On the next invoice for the same document, \`customer.taxId\` alone is enough: the \`name\` is filled from the saved customer (what the request carries always wins; without a saved customer the name falls back to \`Consumidor\`). Manage them with \`GET /v1/customers?search=\`, \`GET\`, \`PATCH\` and \`DELETE /v1/customers/:taxId\`. MCP tools: \`customer_list\`, \`customer_update\`, \`customer_delete\`.
- Customer abroad: send \`customer.foreign\` (\`taxId\` or \`noTaxIdReason\`, \`country\` in ISO2 other than BR, \`postalCode\`, \`city\`, \`region\`, \`street\`, \`number\`, \`district\`) instead of \`customer.taxId\`; \`customer.name\` is then required. The DPS identifies the customer by NIF with the address abroad. It does not declare a service export: the tax treatment does not change. A customer abroad also needs \`service.foreignTrade\` (MCP \`foreign_trade\`): without it the Sefin rejects with E0330 and the API answers \`422\` before queueing. Required: \`serviceMode\` (1 to 5), \`relationship\` (0 to 6), \`currency\` (Banco Central code with 3 numbers: 220 USD, 978 EUR, 540 GBP), \`amountInCurrency\`, \`supportMechanismProvider\` (01 to 08), \`supportMechanismTaker\` (01 to 26), \`temporaryGoodsMovement\` (1 to 3). Optional: \`importDeclarationNumber\` (required if movement is 2, not allowed if 1), \`exportRegistrationNumber\` (required if 3, not allowed if 1), \`invoiceNumber\`, \`exchangeContractNumber\` (NT 009 only), \`sendToMdic\`, \`resultCountry\`. Code 0 is refused by the Sefin.
- Substitution: \`POST /v1/invoices/:id/substitute\` with a \`description\` (15 to 255 characters) issues a new invoice that replaces an \`authorized\` one; only \`service.description\`, \`purchaseOrder\` and \`notes\` can change (for MEI and Simples Nacional the Sefin refuses a substitute that changes the customer, the competence date or the amount). It answers \`202\` with the substitute in \`queued\` and \`substitutesInvoiceId\`. The original becomes \`cancelled\` only after the substitute is authorized (webhook \`nfse.invoice.cancelled\` with \`substitutedBy\`); a refusal leaves it authorized. The substitute uses a credit. An invoice that is not \`authorized\` returns \`409 ERROR_INVOICE_NOT_SUBSTITUTABLE\`. MCP tool: \`nfse_substitute\`.
- Official SDKs in nine languages (same operations, \`X-API-Key\` auth, typed errors, webhook verification): Node.js (\`npm install corvo-nfse-node\`), Python (\`pip install corvo-nfse\`), Go (\`go get github.com/corvo-technology/corvo-nfse-go\`), PHP (\`composer require corvo-technology/corvo-nfse\`), Ruby (\`gem install corvo-nfse\`), Rust (\`cargo add corvo-nfse\`), Java (\`tech.corvo:corvo-nfse\`), Elixir (\`{:corvo_nfse, "~> 0.1.1"}\`) and .NET (\`dotnet add package Corvo.Nfse\`). Each reads \`CORVO_API_KEY\`.
- Open source: the API, the worker and the dashboard are public under AGPL-3.0 at https://github.com/corvo-technology/corvo-nfse, and can be self-hosted with Docker Compose (see SELF_HOSTING.md in the repository).
- Multi-company: one account can hold many issuer companies, each with its own certificate.
- Pricing: the first 5 invoices are free (no plan needed, no credit card) and the sandbox is always free. Plans Solo, Equipe, Empresa and Escala (monthly, or annual with 30% off) and single invoices at R$ 0,99 are public at \`GET https://api.corvo.tech/v1/plans\`. There is no overage billing.`;

const ptIntro = (live: boolean) => `# Corvo

> ${SITE_COPY.pt.tagline}

A Corvo cadastra empresas emissoras, guarda os certificados A1, calcula os tributos antes de emitir, emite a NFS-e de forma assíncrona, acompanha cada mudança de status e entrega XML e PDF por link, webhook ou e-mail. ${ptTypes(live)}

## Fatos rápidos

- URL base da API: \`https://api.corvo.tech/v1\`. Autentique com o header \`X-API-Key\`. Chaves \`corvo_test_\` usam o ambiente de teste (sem valor fiscal); chaves \`corvo_live_\` emitem notas reais.
- Servidor MCP (agentes de IA): \`https://api.corvo.tech/mcp\`. Claude Code, Cursor, Codex, VS Code, Windsurf e Claude Desktop conectam com OAuth no navegador; o usuário escolhe o workspace e o ambiente (teste ou produção) na tela de aprovação.
- Roteiro do agente no MCP: \`cnpj_lookup\` → \`company_create\` → \`certificate_upload\` → \`company_fiscal_status\` → \`nfse_issue\` → \`credits_balance\` → \`credits_purchase\` → \`payment_status\` → segue emitindo. O pagamento é sempre concluído pela pessoa (cartão ou Pix).
- MCP \`certificate_upload\` (escopo opcional \`nfse:certificates\`): \`tax_id\`, \`pfx_base64\` (até 50 KB), \`password\`. A senha fica no cofre do agente; a Corvo guarda criptografado e nunca devolve. Em live, substituir o certificado que a empresa já tem devolve antes uma prévia para confirmar.
- MCP \`credits_purchase\` (escopo opcional \`billing:purchase\`): \`units\` e \`method\` (\`pix\` ou \`card\`); devolve o QR Code e o copia-e-cola do Pix ou o link de pagamento no cartão. Não existe em instalações self-hosted.
- MCP \`payment_status\` (escopo \`billing:purchase\`): \`payment_id\` ou \`session_id\`; devolve pendente, pago (com o novo saldo) ou expirado/cancelado.
- MCP \`nfse_review\` (escopo \`nfse:write\`): \`invoice_id\` e \`action\` (\`retry\` ou \`discard\`) para nota em \`manual_review\`. \`retry\` consulta o portal com o mesmo DPS e nunca emite uma segunda NFS-e; \`discard\` só rejeita se o portal confirmar que o DPS nunca foi registrado (o número é pulado). Em live, as duas devolvem antes uma prévia para confirmar, assim como \`schedule_update\`, \`schedule_resume\`, \`schedule_cancel\`, as emissões e o \`nfse_email_resend\` para um endereço novo.
- MCP indicação, workspaces e equipe (escopos opcionais \`referral:read\`, \`referral:write\`, \`workspace:read\`, \`workspace:manage\`, oferecidos só quando o cliente pede e nunca concedidos por padrão): \`referral_summary\`, \`referral_list\`, \`referral_link_create\` (a pessoa aceita os termos), \`referral_payout_code\`, \`referral_payout_request\` (código do e-mail mais prévia e confirmação), \`workspace_list\`, \`workspace_create\`, \`workspace_rename\`, \`team_list\`, \`team_invite\`, \`team_member_role_update\`, \`team_member_remove\`, \`team_invitation_cancel\`. Mudanças pedem prévia e confirmação, também em conexões de teste.
- Regimes: só MEI e Simples Nacional.
- A emissão é assíncrona: \`POST /v1/invoices\` responde \`202\` e o resultado chega por \`GET /v1/invoices/:id\` ou por webhook. Envie \`Idempotency-Key\` para repetir com segurança.
- Achar a nota pela sua própria referência (o \`externalId\` enviado na emissão): \`GET /v1/invoices/external/{externalId}\` responde como \`GET /v1/invoices/:id\`, procurando em NFS-e, NF-e e NFC-e (\`404\` se nenhuma; \`409 ERROR_EXTERNAL_ID_AMBIGUOUS\` com \`details\` (um item por nota) quando mais de uma tem, pois não é único). \`GET /v1/invoices?externalId=...\` é o filtro exato, para todo \`type\`. MCP: \`nfse_list\` aceita \`external_id\`, e \`nfse_get\` aceita \`external_id\` no lugar de \`invoice_id\`.
- \`POST /v1/invoices/calculate\` mostra os tributos sem emitir.
- Nº do pedido e observações: \`purchaseOrder\` (até 60 caracteres) e \`notes\` (até 2.000) em \`POST /v1/invoices\` saem impressos na nota e não mudam nenhum tributo. Valem também no lote, nas agendas, na planilha (colunas \`pedido\` e \`observacoes\`) e no MCP (\`purchase_order\`, \`notes\`).
- Clientes salvos: depois de uma nota com tomador aceita, a Corvo guarda CPF/CNPJ, nome e e-mail. Na nota seguinte para o mesmo documento basta \`customer.taxId\`: o \`name\` vem do cadastro (o que vem na requisição sempre vale; sem cadastro, o nome sai como \`Consumidor\`). Rotas: \`GET /v1/customers?search=\`, \`GET\`, \`PATCH\` e \`DELETE /v1/customers/:taxId\`. No MCP: \`customer_list\`, \`customer_update\`, \`customer_delete\`.
- Cliente no exterior: envie \`customer.foreign\` (\`taxId\` ou \`noTaxIdReason\`, \`country\` em ISO2 diferente de BR, \`postalCode\`, \`city\`, \`region\`, \`street\`, \`number\`, \`district\`) no lugar de \`customer.taxId\`; \`customer.name\` passa a ser obrigatório. Não declara exportação de serviço: a tributação não muda. Cliente no exterior também exige \`service.foreignTrade\` (MCP \`foreign_trade\`): sem ele a Sefin recusa com E0330 e a API responde \`422\` antes de enfileirar. Obrigatórios: \`serviceMode\` (1 a 5), \`relationship\` (0 a 6), \`currency\` (código do Banco Central com 3 posições: 220 USD, 978 EUR, 540 GBP), \`amountInCurrency\`, \`supportMechanismProvider\` (01 a 08), \`supportMechanismTaker\` (01 a 26), \`temporaryGoodsMovement\` (1 a 3). Opcionais: \`importDeclarationNumber\` (obrigatório se a movimentação for 2, proibido se 1), \`exportRegistrationNumber\` (obrigatório se 3, proibido se 1), \`invoiceNumber\`, \`exchangeContractNumber\` (só NT 009), \`sendToMdic\`, \`resultCountry\`. O código 0 é recusado pela Sefin.
- Substituição: \`POST /v1/invoices/:id/substitute\` com \`description\` (15 a 255 caracteres) emite uma nota que substitui uma \`authorized\`; só mudam \`service.description\`, \`purchaseOrder\` e \`notes\`. A original só passa a \`cancelled\` depois de a substituta ser autorizada. A substituta usa um crédito. No MCP: \`nfse_substitute\`.
- Código aberto: a API, o worker e o painel são públicos sob a AGPL-3.0 em https://github.com/corvo-technology/corvo-nfse e podem ser hospedados por você com Docker Compose (veja SELF_HOSTING.md no repositório).
- SDKs oficiais em nove linguagens; o Java usa a coordenada Maven \`tech.corvo:corvo-nfse\`.
- Preço: as 5 primeiras notas são grátis (sem plano e sem cartão) e a homologação é sempre grátis. Planos Solo, Equipe, Empresa e Escala (mensal, ou anual com 30% de desconto) e notas avulsas a R$ 0,99 em \`GET https://api.corvo.tech/v1/plans\`. Não há cobrança de excedente.`;

interface Labels {
  docs: string;
  faq: string;
  optional: string;
  intro: string;
  full: string;
  fullDesc: string;
  other: string;
  otherDesc: string;
  legal: string;
  title: string;
}

const LABELS: Record<SeoLocale, Labels> = {
  en: {
    docs: "Documentation",
    faq: "Frequently asked questions",
    optional: "Optional",
    intro: "API introduction and quickstart",
    full: "Full documentation as one text file",
    fullDesc: "Every documentation page in English, for AI tools.",
    other: "Documentação em português (llms.txt)",
    otherDesc: "The same index in Brazilian Portuguese.",
    legal: "[Privacy notice](https://www.corvo.tech/en/privacy), [Terms of service](https://www.corvo.tech/en/terms) and [Data processing addendum](https://www.corvo.tech/en/dpa).",
    title: "Corvo API documentation",
  },
  pt: {
    docs: "Documentação",
    faq: "Perguntas frequentes",
    optional: "Opcional",
    intro: "Introdução à API e início rápido",
    full: "Documentação completa em um arquivo",
    fullDesc: "Todas as páginas da documentação em português, para ferramentas de IA.",
    other: "English documentation (llms.txt)",
    otherDesc: "O mesmo índice em inglês.",
    legal: "[Aviso de privacidade](https://www.corvo.tech/pt/privacy), [Termos de uso](https://www.corvo.tech/pt/terms) e [Adendo de tratamento de dados](https://www.corvo.tech/pt/dpa).",
    title: "Documentação da API Corvo",
  },
};

/** One line about the pricing page, with the plans read from the same catalog the page shows. */
function pricingLine(locale: SeoLocale): string {
  const pt = locale === "pt";
  const plans = PLANS.map((plan) => `${plan.slug.charAt(0).toUpperCase()}${plan.slug.slice(1)} ${brl(plan.monthlyCents)}/${pt ? "mês" : "month"} (${planNotes(plan, pt ? "pt" : "en")})`).join("; ");
  const url = pageUrl(locale, PRICING_PATH);
  return pt
    ? `- [Preços](${url}): planos ${plans}; 30% de desconto no anual; o Escala segue a política de uso justo; notas avulsas a ${brl(AVULSO_UNIT_CENTS)} (mínimo ${AVULSO_MIN_UNITS}), cada uma vale 1 nota de serviço ou 10 NF-e/cupons; as 5 primeiras notas são grátis.`
    : `- [Pricing](${url}): plans ${plans}; 30% off annually; Escala follows the fair use policy; single invoices at ${brl(AVULSO_UNIT_CENTS)} (minimum ${AVULSO_MIN_UNITS}), each worth 1 service invoice or 10 NF-e/receipts; the first 5 invoices are free.`;
}

export const LLMS_PATHS: Record<SeoLocale, { index: string; full: string }> = {
  en: { index: `${SITE_URL}/llms.txt`, full: `${SITE_URL}/llms-full.txt` },
  pt: { index: `${SITE_URL}/pt/llms.txt`, full: `${SITE_URL}/pt/llms-full.txt` },
};

const MESSAGES = { en, pt };
const allSlugs = () => DOC_GROUPS.flatMap((group) => group.slugs);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** One line per live integration page (the title and description are the ones the page shows in search). */
function integrationPages(locale: SeoLocale): string[] {
  const messages = (MESSAGES[locale] as unknown as { IntegrationPage: { platforms: Record<string, { title: string; desc: string }> } }).IntegrationPage;
  return LIVE_INTEGRATIONS.map((platform) => {
    const page = messages.platforms[platform.id];
    return `- [${page.title}](${pageUrl(locale, `/integrations/${platform.id}`)}): ${oneLine(page.desc)}`;
  });
}

/** One line per blog post, plus the index. The blog is written in Portuguese for both llms.txt files. */
function blogGuides(locale: SeoLocale): string[] {
  return [
    `- [Blog](${blogUrl()}): ${
      locale === "en" ? "plain-language guides on issuing NFS-e, in Portuguese." : "guias em linguagem simples sobre como emitir NFS-e."
    }`,
    ...POSTS.map((post) => `- [${post.title}](${postUrl(post.slug)}): ${oneLine(post.description)}`),
  ];
}

/** Landing pages for two searches: invoices through an AI assistant and NFS-e for an accounting firm's clients. */
function productPages(locale: SeoLocale): string[] {
  return locale === "en"
    ? [
        `- [About Corvo: official facts](${pageUrl(locale, ABOUT_PATH)}): what Corvo is, supported documents, who it is and is not for, integration, license, company and pricing.`,
        `- [NFS-e by API and MCP](${pageUrl(locale, "/nfs-e")}): service invoices on the national standard for MEI and Simples Nacional; how asynchronous issuance, webhooks and cancellation work.`,
        `- [Open source: cloud or your own server](${pageUrl(locale, "/open-source")}): Corvo is open source (AGPL-3.0) and can be self-hosted with Docker Compose; a table compares Corvo Cloud with self-hosted (who runs it, billing, requirements, support).`,
        `- [Issue invoices with AI (MCP)](${pageUrl(locale, "/ai")}): connect Claude Code, Cursor or another MCP client and ask for an NFS-e in a chat; you check the data and confirm.`,
        `- [FAQ: frequently asked questions about Corvo](${pageUrl(locale, FAQ_PATH)}): direct answers on what Corvo is, who it is for, pricing, NFS-e, NF-e, NFC-e, AI (MCP), the API and the tax reform.`,
        `- [For accountants (office mode)](${pageUrl(locale, "/accountants")}): one procurator certificate issues NFS-e for many client companies that granted an electronic power of attorney; NFS-e only, off by default.`,
      ]
    : [
        `- [Sobre a Corvo: fatos oficiais](${pageUrl(locale, ABOUT_PATH)}): o que é a Corvo, documentos suportados, para quem é e para quem não é, integração, licença, empresa e preços.`,
        `- [NFS-e por API e MCP](${pageUrl(locale, "/nfs-e")}): nota de serviço no padrão nacional para MEI e Simples Nacional; como funcionam a emissão assíncrona, os webhooks e o cancelamento.`,
        `- [Open source: na nuvem ou no seu servidor](${pageUrl(locale, "/open-source")}): a Corvo é open source (AGPL-3.0) e pode ser hospedada por você com Docker Compose; uma tabela compara a Corvo Cloud com o self-hosted (quem opera, cobrança, requisitos, suporte).`,
        `- [Nota fiscal com IA (MCP)](${pageUrl(locale, "/ai")}): conecte o Claude Code, o Cursor ou outro cliente MCP e peça a NFS-e numa conversa; você confere os dados e confirma.`,
        `- [Perguntas frequentes sobre a Corvo](${pageUrl(locale, FAQ_PATH)}): respostas diretas sobre o que é a Corvo, para quem é, preço, NFS-e, NF-e, NFC-e, IA (MCP), API e reforma tributária.`,
        `- [Para contadores (modo escritório)](${pageUrl(locale, "/accountants")}): um certificado de procurador emite NFS-e de várias empresas clientes que deram procuração eletrônica; só NFS-e, desligado por padrão.`,
      ];
}

/** The full site FAQ (the /faq page), grouped by topic, under one heading that links to the page. */
function siteFaqBlock(locale: SeoLocale, municipalities?: MunicipalityData): string {
  const title = locale === "en" ? "Corvo FAQ: direct answers" : "FAQ da Corvo: respostas diretas";
  const page = pageUrl(locale, FAQ_PATH);
  return `## ${title}\n\n${locale === "en" ? "The same questions and answers as the page" : "As mesmas perguntas e respostas da página"} ${page}\n\n${siteFaqMarkdown(locale, undefined, municipalities)}`;
}

/** What Corvo is building: the titles of "planned" and "in progress", under one heading that links to the page. */
export interface RoadmapForLlms {
  planned: string[];
  inProgress: string[];
}

function roadmapBlock(locale: SeoLocale, roadmap: RoadmapForLlms): string {
  const pt = locale === "pt";
  const list = (titles: string[]) => (titles.length > 0 ? titles.map((title) => `- ${oneLine(title)}`).join("\n") : `- ${pt ? "(nada por enquanto)" : "(nothing for now)"}`);
  return [
    "## Roadmap",
    `${pt ? "O que a Corvo planejou e está fazendo, como na página" : "What Corvo has planned and is building, as on the page"} ${pageUrl(locale, ROADMAP_PATH)}`,
    `### ${pt ? "Planejado" : "Planned"}\n\n${list(roadmap.planned)}`,
    `### ${pt ? "Em andamento" : "In progress"}\n\n${list(roadmap.inProgress)}`,
  ].join("\n\n");
}

/** Listed only in the cloud: a self-hosted install has no such page. */
function implementationLine(locale: SeoLocale): string {
  const page = pageUrl(locale, IMPLEMENTATION_PATH);
  return locale === "en"
    ? `- [On-premises setup](${page}): Corvo installed, configured and taught on a company's own server, paid once; updates are not included. Request a proposal by the form.`
    : `- [Implantação em empresas](${page}): a Corvo instalada, configurada e ensinada no servidor da empresa, paga uma vez; atualizações não incluídas. A proposta é pedida pelo formulário.`;
}

export async function loadImplementationForLlms(): Promise<boolean> {
  return (await fetchDeploymentConfig()).deploymentMode === "cloud";
}

/** Listed only while the program is on. */
function referralLine(locale: SeoLocale): string {
  const page = pageUrl(locale, REFERRAL_PATH);
  return locale === "en"
    ? `- [Referral program](${page}): commission on what a referred customer pays, withdrawn by Pix; the current rates and terms are on the page.`
    : `- [Programa de indicação](${page}): comissão sobre o que o cliente indicado paga, com saque por Pix; taxas e termos em vigor estão na página.`;
}

/**
 * `roadmap` is passed only in the cloud, when the list is known: a self-hosted instance has no
 * roadmap. `referral` is true only while the referral program is on.
 */
export function buildLlmsTxt(locale: SeoLocale, roadmap: RoadmapForLlms | null = null, referral = false, implementation = false, municipalities?: MunicipalityData): string {
  const tree = getDocsTree(locale)!;
  const labels = LABELS[locale];
  const other: SeoLocale = locale === "en" ? "pt" : "en";
  const docs = [
    `- [${labels.intro}](${pageUrl(locale, "/docs")})`,
    pricingLine(locale),
    ...allSlugs().map((slug) => {
      const page = tree.pages[slug];
      const description = page.description ? `: ${oneLine(page.description)}` : "";
      return `- [${page.title}](${pageUrl(locale, `/docs/${slug}`)})${description}`;
    }),
  ];
  const optional = [
    `- [${labels.full}](${LLMS_PATHS[locale].full}): ${labels.fullDesc}`,
    `- [${labels.other}](${LLMS_PATHS[other].index}): ${labels.otherDesc}`,
    `- [Corvo](${pageUrl(locale)})`,
    `- ${labels.legal}`,
  ];
  return [
    (locale === "en" ? enIntro : ptIntro)(nfeProductionEnabled()),
    `## ${labels.docs}\n\n${docs.join("\n")}`,
    `## ${locale === "en" ? "Product pages" : "Páginas do produto"}\n\n${[...productPages(locale), ...(implementation ? [implementationLine(locale)] : []), ...(referral ? [referralLine(locale)] : [])].join("\n")}`,
    `## ${locale === "en" ? "Integrations" : "Integrações"}\n\n${integrationPages(locale).join("\n")}`,
    `## ${locale === "en" ? "Guides (blog, in Portuguese)" : "Guias (blog)"}\n\n${blogGuides(locale).join("\n")}`,
    `## ${labels.faq}\n\n${faqMarkdown(locale)}`,
    siteFaqBlock(locale, municipalities),
    ...(roadmap ? [roadmapBlock(locale, roadmap)] : []),
    `## ${labels.optional}\n\n${optional.join("\n")}`,
  ].join("\n\n") + "\n";
}

export function buildLlmsFull(locale: SeoLocale, municipalities?: MunicipalityData): string {
  const tree = getDocsTree(locale)!;
  const body = [
    `# ${LABELS[locale].title}\n\n> ${SITE_COPY[locale].tagline}\n\nBase URL: https://api.corvo.tech/v1 · MCP: https://api.corvo.tech/mcp · Site: ${pageUrl(locale)}`,
    sectionToMarkdown(tree.home, 2),
    `## ${LABELS[locale].faq}\n\n${faqMarkdown(locale)}`,
    siteFaqBlock(locale, municipalities),
    ...allSlugs().map((slug) => `${sectionToMarkdown(slug === "municipalities" ? municipalitiesPage(locale, municipalities) : tree.pages[slug], 2)}\n\nSource: ${pageUrl(locale, `/docs/${slug}`)}`),
    ...POSTS.map((post) => postToMarkdown(post, postUrl(post.slug))),
  ].join("\n\n---\n\n");
  return `${body}\n`;
}

/**
 * The roadmap block of llms.txt: only in the cloud and only when the public list could be read
 * (an unreachable API leaves the section out rather than failing the file).
 */
export async function loadRoadmapForLlms(locale: SeoLocale): Promise<RoadmapForLlms | null> {
  if ((await fetchDeploymentConfig()).deploymentMode !== "cloud") return null;
  const items = await fetchPublicRoadmap();
  if (!items) return null;
  const { planned, inProgress } = roadmapTitles(items, locale);
  return { planned, inProgress };
}

export function markdownResponse(body: string): Response {
  return new Response(body, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600, s-maxage=3600" },
  });
}
