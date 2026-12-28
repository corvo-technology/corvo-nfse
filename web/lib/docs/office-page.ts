import type { DocBlock, DocSection, DocsLocale } from "./types";

/** Both languages come from one builder, so the pages can never drift apart in structure. */
const loc = <T>(locale: DocsLocale, en: T, pt: T): T => (locale === "pt" ? pt : en);

const CURL = `# 1. Turn the office mode on (admin)
curl -X PATCH "$BASE_URL/settings" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "proxyMode": true }'

# 2. Upload the proxy certificate (A1 .pfx or .p12)
curl -X POST "$BASE_URL/certificates" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -F "file=@procurador.pfx" \\
  -F "password=$CERT_PASSWORD"

# 3. Register client companies by CNPJ, all issuing with that certificate
curl -X POST "$BASE_URL/companies/batch" \\
  -H "X-API-Key: $CORVO_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{ "certificateId": "<certificate id>", "items": [ { "cnpj": "11222333000181" }, { "cnpj": "11444777000161", "aliquota": "6.54" } ] }'`;

const BATCH_RESPONSE = `{
  "data": {
    "created": 1,
    "exists": 0,
    "errors": 1,
    "results": [
      { "cnpj": "11222333000181", "status": "created", "companyId": "5b0e7c5a-5d0b-4f45-8d6c-3a2a1e9d7f20" },
      { "cnpj": "11444777000161", "status": "error", "code": "SIMPLES_RATE_REQUIRED", "message": "..." }
    ]
  }
}`;

export function officePage(locale: DocsLocale): DocSection {
  const t = <T>(en: T, pt: T) => loc(locale, en, pt);
  const blocks: DocBlock[] = [
    { kind: "text", body: t(
      "The office mode is for accounting firms: you upload **one certificate of the proxy** (the accountant's e-CPF or the firm's e-CNPJ) and issue NFS-e for many client companies that granted a power of attorney for the NFS-e service in the Receita portal. Each company is still its own company in Corvo, with its own CNPJ, series, numbering and notes; what is shared is the certificate that signs the notes.",
      "O modo escritório é para escritórios de contabilidade: você sobe **um certificado do procurador** (o e-CPF do contador ou o e-CNPJ do escritório) e emite NFS-e por várias empresas clientes que deram procuração para o serviço NFS-e no Portal da Receita. Cada empresa continua sendo uma empresa própria na Corvo, com CNPJ, série, numeração e notas próprios; o que se compartilha é o certificado que assina as notas.",
    ) },
    { kind: "callout", tone: "warn", body: t(
      "It ships **off** and needs to be released. The installation must offer it (operator switch `NFSE_PROXY_MODE_ENABLED`, off by default): until then `PATCH /v1/settings` with `proxyMode: true` answers 422 `ERROR_PROXY_MODE_UNAVAILABLE`. `GET /v1/settings` tells you in `proxyModeAvailable`. Once released, each workspace turns it on by itself, and while it is off nothing of it appears in the dashboard, the API or MCP (the new routes answer 422 `ERROR_PROXY_MODE_DISABLED`).",
      "Ele vem **desligado** e precisa de liberação. A instalação precisa oferecê-lo (chave do operador `NFSE_PROXY_MODE_ENABLED`, desligada por padrão): até lá, `PATCH /v1/settings` com `proxyMode: true` responde 422 `ERROR_PROXY_MODE_UNAVAILABLE`. `GET /v1/settings` informa em `proxyModeAvailable`. Liberado, cada workspace liga por conta própria, e enquanto estiver desligado nada dele aparece no painel, na API nem no MCP (as rotas novas respondem 422 `ERROR_PROXY_MODE_DISABLED`).",
    ) },
    { kind: "callout", tone: "warn", body: t(
      "Issuing with a proxy certificate is **in validation** with the national environment. Corvo does not check the power of attorney beforehand: the government checks it when the note is issued. How the government answers in every case is not fully confirmed yet, so test in `test` before relying on it in `live`.",
      "Emitir com certificado de procurador está **em validação** com o ambiente nacional. A Corvo não confere a procuração antes: quem confere é o governo, na hora de emitir. Como o governo responde em cada caso ainda não está totalmente confirmado, então teste em `test` antes de contar com isso em `live`.",
    ) },
    { kind: "heading", level: 2, body: t("How it works", "Como funciona") },
    { kind: "list", items: [
      t("Turn the mode on in the dashboard (Settings, Workspace tab) or with `PATCH /v1/settings`. Needs the admin permission `settings.manage`.", "Ligue o modo no painel (Configurações, aba Workspace) ou com `PATCH /v1/settings`. Exige a permissão de admin `settings.manage`."),
      t("Upload the proxy certificate with `POST /v1/certificates`. It is not tied to one company, and Corvo does not check the CNPJ of the companies against it.", "Suba o certificado do procurador com `POST /v1/certificates`. Ele não é de uma empresa só, e a Corvo não confere o CNPJ das empresas contra ele."),
      t("Register the companies by CNPJ, one by one or in a batch, pointing them to that certificate (`certificateId`).", "Cadastre as empresas pelo CNPJ, uma a uma ou em lote, apontando para esse certificado (`certificateId`)."),
      t("Issue NFS-e as usual. Each company's `proxyStatus` shows whether the power of attorney was last seen working.", "Emita NFS-e como sempre. O `proxyStatus` de cada empresa mostra se a procuração foi vista funcionando por último."),
    ] },
    { kind: "heading", level: 2, body: t("API routes", "Rotas da API") },
    { kind: "table", head: [t("Method", "Método"), t("Route", "Rota"), t("Description", "Descrição")], rows: [
      ["GET", "`/v1/settings`", t("The office-mode settings: `proxyMode`, `defaultDpsSeries`, `effectiveDefaultDpsSeries`, `proxyModeAvailable`.", "As configurações do modo escritório: `proxyMode`, `defaultDpsSeries`, `effectiveDefaultDpsSeries`, `proxyModeAvailable`.")],
      ["PATCH", "`/v1/settings`", t("Turns the mode on or off and sets `defaultDpsSeries` (`null` goes back to the default: series 2 in the office mode, 1 otherwise). Turning it off answers 409 `ERROR_PROXY_MODE_IN_USE` while companies still issue with a proxy certificate.", "Liga ou desliga o modo e define `defaultDpsSeries` (`null` volta ao padrão: série 2 no modo escritório, 1 nos demais). Desligar responde 409 `ERROR_PROXY_MODE_IN_USE` enquanto houver empresas emitindo com certificado de procurador.")],
      ["POST", "`/v1/certificates`", t("Uploads the proxy certificate (`multipart/form-data`: `file`, `password`). Never returns the file, the password or the holder CPF/CNPJ, only the holder name.", "Sobe o certificado do procurador (`multipart/form-data`: `file`, `password`). Nunca devolve o arquivo, a senha nem o CPF/CNPJ do titular, só o nome do titular.")],
      ["GET", "`/v1/certificates`", t("Lists the proxy certificates with `holderName`, validity and `companiesCount`.", "Lista os certificados de procurador com `holderName`, validade e `companiesCount`.")],
      ["POST", "`/v1/certificates/:id/replace`", t("Replaces the certificate and moves its companies to the new one. `holderChanged: true` warns that the power of attorney must cover the new holder too.", "Troca o certificado e move as empresas dele para o novo. `holderChanged: true` avisa que a procuração também precisa valer para o novo titular.")],
      ["DELETE", "`/v1/certificates/:id`", t("Removes it. 409 `ERROR_CERTIFICATE_IN_USE` while a company still uses it.", "Remove. 409 `ERROR_CERTIFICATE_IN_USE` enquanto alguma empresa ainda usar.")],
      ["PATCH", "`/v1/companies/:id`", t("Accepts `certificateId`, an own or a proxy certificate of the workspace. `null` detaches the company, only from a proxy certificate.", "Aceita `certificateId`, um certificado próprio ou de procurador do workspace. `null` desvincula a empresa, só de certificado de procurador.")],
      ["POST", "`/v1/companies/batch`", t("Registers up to 100 companies by CNPJ (`items`, optional `certificateId`). Answers one line per CNPJ.", "Cadastra até 100 empresas pelo CNPJ (`items`, `certificateId` opcional). Responde uma linha por CNPJ.")],
      ["GET", "`/v1/companies?proxyStatus=problem`", t("Only the companies whose power of attorney had a problem.", "Só as empresas cuja procuração teve problema.")],
      ["PUT", "`/v1/companies/:id/dps-sequence`", t("Sets the DPS `series` of the company (1 to 99999), only before its first number is reserved (`ERROR_DPS_SERIES_LOCKED`).", "Define a `series` da DPS da empresa (1 a 99999), só antes de reservar o primeiro número (`ERROR_DPS_SERIES_LOCKED`).")],
    ] },
    { kind: "code", label: t("From turning it on to the first companies", "Do ligar até as primeiras empresas"), language: "bash", code: CURL },
    { kind: "heading", level: 2, body: t("Batch registration", "Cadastro em lote") },
    { kind: "text", body: t(
      "`POST /v1/companies/batch` takes `items` (at most 100, more answers 422 `ERROR_BATCH_TOO_LARGE`), each with `cnpj` and, when needed, `regime` and `aliquota` (the effective Simples Nacional rate, required for a Simples Nacional company). Name, address and municipality come from the public CNPJ registry. A bad row never stops the others: each one answers `created`, `exists` (the workspace already had it) or `error` with a `code`, in the order sent. The new companies take the default DPS series of the workspace. The row `code` values (such as `SIMPLES_RATE_REQUIRED`) come without the `ERROR_` prefix that HTTP errors carry. 5 calls per minute.",
      "`POST /v1/companies/batch` recebe `items` (no máximo 100; mais que isso responde 422 `ERROR_BATCH_TOO_LARGE`), cada um com `cnpj` e, quando preciso, `regime` e `aliquota` (a alíquota efetiva do Simples Nacional, obrigatória para empresa do Simples). Nome, endereço e município vêm da consulta pública de CNPJ. Uma linha ruim nunca para as outras: cada uma responde `created`, `exists` (o workspace já tinha) ou `error` com um `code`, na ordem enviada. As empresas novas usam a série de DPS padrão do workspace. Os `code` de cada linha (como `SIMPLES_RATE_REQUIRED`) vêm sem o prefixo `ERROR_` que os erros HTTP levam. 5 chamadas por minuto.",
    ) },
    { kind: "code", label: t("200 OK", "200 OK"), language: "json", code: BATCH_RESPONSE },
    { kind: "heading", level: 2, body: t("What the responses carry", "O que as respostas trazem") },
    { kind: "table", head: [t("Field", "Campo"), t("Where", "Onde"), t("Meaning", "Significado")], rows: [
      ["`certificateId`", t("company", "empresa"), t("The certificate the company issues with: its own or a proxy one.", "O certificado com que a empresa emite: o próprio ou o de procurador.")],
      ["`dpsSeries`", t("company", "empresa"), t("The DPS series of the company.", "A série da DPS da empresa.")],
      ["`proxyStatus`", t("company", "empresa"), t("`unknown` (not seen yet), `ok` (a note was authorized with the proxy certificate) or `problem` (the last note was refused for lack of a power of attorney).", "`unknown` (ainda não visto), `ok` (uma nota foi autorizada com o certificado de procurador) ou `problem` (a última nota foi recusada por falta de procuração).")],
      ["`proxyCheckedAt`, `proxyLastError`", t("company", "empresa"), t("When `proxyStatus` was last confirmed, and a readable explanation of the last refusal.", "Quando o `proxyStatus` foi confirmado por último, e uma explicação legível da última recusa.")],
      ["`certificate.id`", t("invoice", "nota"), t("The certificate that signed the last attempt.", "O certificado que assinou a última tentativa.")],
      ["`authorizedBy`", t("invoice", "nota"), t("Who asked for the note: only the kind of requester and a label, never an id.", "Quem pediu a nota: só o tipo de solicitante e um rótulo, nunca um id.")],
    ] },
    { kind: "heading", level: 3, body: t("A note refused for lack of a power of attorney", "Nota recusada por falta de procuração") },
    { kind: "text", body: t(
      "A note refused because the company did not grant the power of attorney is `rejected` with `lastErrorCode` `NFSE_PROXY_NOT_AUTHORIZED` and a message saying what to do: register the power of attorney in the Receita portal for the holder of the certificate with the NFS-e service, or upload the company's own certificate. The credit goes back, the company's `proxyStatus` becomes `problem`, and it returns to `ok` when the next note is authorized.",
      "Uma nota recusada porque a empresa não deu a procuração fica `rejected` com `lastErrorCode` `NFSE_PROXY_NOT_AUTHORIZED` e uma mensagem dizendo o que fazer: cadastrar a procuração no Portal da Receita para o titular do certificado com o serviço NFS-e, ou subir o certificado próprio da empresa. O crédito volta, o `proxyStatus` da empresa vira `problem`, e volta a `ok` quando a próxima nota for autorizada.",
    ) },
    { kind: "heading", level: 2, body: t("Errors", "Erros") },
    { kind: "table", head: [t("Code", "Código"), "Status", t("When", "Quando")], rows: [
      ["`ERROR_PROXY_MODE_UNAVAILABLE`", "422", t("The installation does not offer the office mode.", "A instalação não oferece o modo escritório.")],
      ["`ERROR_PROXY_MODE_DISABLED`", "422", t("A proxy feature was used with the mode off. Turn it on in `PATCH /v1/settings`.", "Um recurso de procurador foi usado com o modo desligado. Ligue em `PATCH /v1/settings`.")],
      ["`ERROR_PROXY_MODE_IN_USE`", "409", t("Turning the mode off while companies still issue with a proxy certificate.", "Desligar o modo enquanto empresas ainda emitem com certificado de procurador.")],
      ["`ERROR_CERTIFICATE_IN_USE`", "409", t("Removing a certificate that companies still use.", "Remover um certificado que empresas ainda usam.")],
      ["`ERROR_CERTIFICATE_ALREADY_EXISTS`", "409", t("The same file was already uploaded.", "O mesmo arquivo já foi enviado.")],
      ["`ERROR_CERTIFICATE_NOT_IN_TENANT`", "422", t("The certificate is not of this workspace and environment.", "O certificado não é deste workspace e ambiente.")],
      ["`ERROR_CERTIFICATE_NOT_ACTIVE`", "422", t("The certificate is expired or revoked.", "O certificado está vencido ou revogado.")],
      ["`ERROR_CERTIFICATE_DETACH_NOT_ALLOWED`", "422", t("`certificateId: null` on a company that issues with its own certificate or has none.", "`certificateId: null` numa empresa que emite com o próprio certificado ou não tem nenhum.")],
      ["`ERROR_PROXY_CERTIFICATE_NOT_ALLOWED`", "422", t("NF-e or NFC-e with a proxy certificate.", "NF-e ou NFC-e com certificado de procurador.")],
      ["`ERROR_BATCH_TOO_LARGE`", "422", t("More than 100 rows in the batch.", "Mais de 100 linhas no lote.")],
      ["`ERROR_DPS_SERIES_INVALID`, `ERROR_DPS_SERIES_LOCKED`", "422", t("The series is not a number from 1 to 99999, or the company already used numbers in its series.", "A série não é um número de 1 a 99999, ou a empresa já usou números na série dela.")],
    ] },
    { kind: "heading", level: 2, body: t("Through MCP", "Pelo MCP") },
    { kind: "text", body: t(
      "Assistants can do the same with these tools (see the MCP page). With the mode off they answer explaining it and how to turn it on.",
      "Assistentes fazem o mesmo com estas ferramentas (veja a página de MCP). Com o modo desligado, elas respondem explicando e como ligar.",
    ) },
    { kind: "table", head: [t("Tool", "Ferramenta"), t("What it does", "O que faz")], rows: [
      ["`workspace_settings_update`", t("Turns the office mode on or off and sets the default DPS series. Previews first, then `confirm: true` with the `confirmation_token`; admin only.", "Liga ou desliga o modo escritório e define a série padrão da DPS. Mostra uma prévia e depois pede `confirm: true` com o `confirmation_token`; só admin.")],
      ["`certificate_upload`", t("Without `tax_id` it uploads a proxy certificate (needs the office mode). With `tax_id` it is the own certificate of that company, as before.", "Sem `tax_id`, sobe um certificado de procurador (exige o modo escritório). Com `tax_id`, é o certificado próprio daquela empresa, como antes.")],
      ["`certificate_list`", t("Lists the workspace certificates and the companies that use each.", "Lista os certificados do workspace e as empresas que usam cada um.")],
      ["`certificate_replace`", t("Replaces a proxy certificate: previews how many companies change, then asks for the confirmation.", "Troca um certificado de procurador: mostra quantas empresas mudam e depois pede a confirmação.")],
      ["`company_create`, `company_update`", t("Accept `certificate_id` to point the company to a certificate.", "Aceitam `certificate_id` para apontar a empresa para um certificado.")],
      ["`company_create_batch`", t("Registers several companies by CNPJ: a preview per row and then `confirm: true` with the `confirmation_token`.", "Cadastra várias empresas pelo CNPJ: uma prévia por linha e depois `confirm: true` com o `confirmation_token`.")],
      ["`company_list`", t("Filters with `proxy_status`, for example `problem`.", "Filtra com `proxy_status`, por exemplo `problem`.")],
    ] },
    { kind: "heading", level: 2, body: t("NF-e and NFC-e need the own certificate", "NF-e e NFC-e exigem o certificado próprio") },
    { kind: "callout", tone: "danger", body: t(
      "The proxy certificate is for NFS-e only. The SEFAZ only accepts the certificate of the company that issues, so NF-e and NFC-e need the **own certificate** of each company (422 `ERROR_PROXY_CERTIFICATE_NOT_ALLOWED` otherwise). A company can have both: its own for NF-e and NFC-e and the proxy's for NFS-e.",
      "O certificado de procurador vale só para NFS-e. A SEFAZ só aceita o certificado da própria empresa que emite, então NF-e e NFC-e exigem o **certificado próprio** de cada empresa (422 `ERROR_PROXY_CERTIFICATE_NOT_ALLOWED` caso contrário). Uma empresa pode ter os dois: o próprio para NF-e e NFC-e e o do procurador para NFS-e.",
    ) },
    { kind: "heading", level: 2, body: t("In the dashboard", "No painel") },
    { kind: "list", items: [
      t("Settings, Workspace tab: the office-mode switch and the default DPS series (admins).", "Configurações, aba Workspace: o interruptor do modo escritório e a série padrão da DPS (admins)."),
      t("Companies: \"My power of attorney\" (upload or replace the certificate, see the holder name, validity and how many companies use it), \"Add in batch\" and the filter for companies with a power-of-attorney problem.", "Empresas: \"Minha procuração\" (subir ou trocar o certificado, ver o nome do titular, a validade e quantas empresas usam), \"Adicionar em lote\" e o filtro de empresas com problema de procuração."),
      t("Company page: which certificate it issues with (own or proxy), the state of the power of attorney and the DPS series.", "Página da empresa: com qual certificado ela emite (próprio ou de procurador), o estado da procuração e a série da DPS."),
    ] },
  ];
  return {
    title: t("Office mode (power of attorney)", "Modo escritório (procuração)"),
    description: t(
      "For accounting firms: one proxy certificate to issue NFS-e for many client companies. Routes, MCP tools and limits. Off by default.",
      "Para escritórios de contabilidade: um certificado de procurador para emitir NFS-e por várias empresas clientes. Rotas, ferramentas MCP e limites. Desligado por padrão.",
    ),
    blocks,
  };
}
