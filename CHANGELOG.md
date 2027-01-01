# Changelog

All notable changes to Corvo NFS-e. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
There are no tagged releases yet: the maintained version is the current code on `main`.

## Unreleased

### Fixed: HTTP 403 sem corpo da Sefin no envio da DPS rejeitava a nota

- Um 403 da Sefin sem resposta no formato dela (sem corpo, página de WAF/gateway ou JSON solto como `{"erro":"Acesso negado"}`) no envio da DPS virava rejeição definitiva na primeira tentativa, estornava o crédito e mandava o e-mail de rejeição ao cliente. Agora o resultado é incerto: a nota fica em `reconciliation_required` e é tentada de novo; cada tentativa consulta a DPS e só reenvia a mesma DPS se ela não existir.
- Esgotadas as tentativas (ou o teto de horas incertas), a nota vai para revisão manual, sem e-mail de rejeição e sem estorno. O crédito só volta quando a rejeição é confirmada.
- Não mudou: 403 com resposta da Sefin (`erro`/`erros` com código ou descrição), rejeições da Receita com código, recusa por falta de procuração, aviso de 403 na consulta de numeração e cancelamento.

### Fixed: modalidade do frete da NF-e
- A NF-e saía sempre com `modFrete` 9 (sem transporte), mesmo com frete cobrado. Agora, sem escolha, sai `0` (por conta do remetente) quando há frete nos itens e `9` quando não há. Notas já salvas não mudam.
- **API.** `POST /v1/invoices` (`type: "nfe"`) aceita `modFrete` (0, 1, 2, 3, 4 ou 9) e a consulta da NF-e o devolve. A NFC-e continua com `9`.
- **Painel.** Novo campo "Frete" na emissão da NF-e.

### Added: NF-e automática nas integrações (desligada por padrão)
- A conexão da Pagar.me, Eduzz ou Monetizze pode emitir NF-e em vez de NFS-e. A venda sem dado fiscal, endereço, produto ligado ou com valor que não bate espera e mostra o motivo. Reembolso cancela pela regra da conexão.
- **Privacidade.** Venda não finalizada parada há 90 dias perde o endereço de entrega (com `DATA_RETENTION_ENABLED`).
- **Configuração.** Nova variável `INTEGRATIONS_NFE_ENABLED`, desligada por padrão.
- **Migration.** `1798700000000-AddIntegrationProductInvoice` (colunas novas e a tabela `integration_product_links`).

### Added: verificação quase invisível no login por e-mail
- O pedido do código de login pode exigir o Cloudflare Turnstile. Só aparece algo na tela se a Cloudflare pedir uma confirmação.
- **Configuração.** Nova variável `TURNSTILE_LOGIN_ENABLED`, desligada por padrão. Ligada, exige `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` e o hostname da tela de login em `TURNSTILE_ALLOWED_HOSTNAMES`.
- **API.** A rota do código passa a ler o cabeçalho `x-turnstile-token`. `GET /v1/config` ganha `turnstileLogin`.

### Added: página de implantação em empresas
- **Site (só na nuvem).** `/pt/implementation` e `/en/implementation`: uma empresa pede a Corvo instalada no próprio servidor. Links no rodapé e em `/open-source`.
- **API.** Rota pública `POST /v1/public/implementation-requests`, fora do contrato público, com Turnstile e limite por IP. O pedido é gravado e avisado por e-mail.
- **Configuração.** Nova variável `IMPLEMENTATION_REQUEST_EMAIL`. Sem ela, o pedido é gravado e não sai e-mail.
- **Admin.** Aba Implantações: lista os pedidos, muda a situação e apaga. Pedidos não fechados são apagados 12 meses depois da última mudança de situação.
- **Migration.** `1798400000000-CreateImplementationRequests` (tabela nova).

### Added: página de status com medição
- `/status` mostra se a API, o painel e a emissão estão no ar, com o histórico de um monitor externo (90 dias no computador, 30 no celular), o estado dos sistemas do governo e o que já aconteceu. Falhas do governo não entram na conta. A página existe só na nuvem.
- **API.** `GET /v1/health/api` e `/v1/health/emission` respondem 503 quando há problema; `/v1/health/government` resume o que foi observado. `live` e `ready` não mudam. Fora do contrato público.
- **Self-host.** O serviço `web` do Compose passa a receber `DEPLOYMENT_MODE`.

### Changed: cotas separadas por tipo de nota e Escala ilimitado
- **Duas cotas por período.** Notas de serviço (NFS-e) e NF-e + NFC-e juntas: Solo 100 e 500, Equipe 250 e 2.000, Empresa 1.200 e 4.000; o Escala passa a ser ilimitado. Os preços não mudam.
- **Avulsas.** 1 avulsa vale 1 NFS-e ou 10 NF-e/NFC-e. O que sobra de um pacote de 10 não expira.
- **Migration** (só acrescenta): períodos pagos abertos ganham a cota de produto do plano, e os do Empresa e do Escala a nova cota de serviço. A tabela `document_credit_prices` deixa de ser lida.
- **API (contrato 0.8.0).** Os campos antigos falam das notas de serviço; `services`, `products`, `unlimited` e `packRemaining` são novos. Veja `docs/openapi/CHANGELOG.md`.
- **Uso justo.** Uma conta de plano ilimitado com mais de `MONITOR_FAIR_USE_NOTES` notas no período (padrão 10000) entra no resumo diário do vigia. Nada é bloqueado.

### Changed: roadmap mais curto
- A coluna "Lançado" mostra os 3 lançamentos mais recentes; "Ver todos" abre o resto, e o total continua no topo da coluna.
- Novo status `archived` (Arquivado): o item fica guardado e sai do site público e do painel, mantendo a data de lançamento. A migration não arquiva nenhum item.

### Fixed: tela de exclusão e e-mails em português
- **Exclusão.** A tela pede o nome atual do workspace mesmo depois de renomear, sem recarregar; o nome não diferencia maiúsculas nem espaços sobrando; o botão diz o que falta; o reenvio do código mostra a contagem regressiva.
- **E-mails.** Os avisos que saíam em português e inglês passam a sair só em português.

### Added: workspaces pela API pública (contrato 0.7.0)
- Uma chave `full_access` cria workspaces que usam o plano dela (`POST /workspaces`), lista, altera limite e `externalId`, consulta o consumo e age em cada um pelo cabeçalho `Corvo-Workspace`. A chave não muda e, sem o cabeçalho, nada muda.
- Os webhooks do workspace que paga também recebem os eventos dos workspaces que usam o plano, e todo evento passa a ter `workspaceId`.
- O limite de requisições passa a ser de 300 por minuto por chave e workspace, com teto de 1200 por chave (`RATE_LIMIT_API_KEY_TOTAL`).

### Added: workspace que usa o plano de outro workspace (API)
- `POST /workspaces` aceita `billing: "shared"` e `monthlyLimit`; `GET /workspaces/usage`, `PATCH /workspaces/:id` e `POST /workspaces/current/limit-request`.
- Só a contagem de notas é compartilhada: os dados de cada workspace continuam isolados. Compra e pagamentos ficam no workspace que paga.

### Changed: NFC-e em mais estados
- **Estados.** A NFC-e tem endereços cadastrados em todos os estados, menos AM e MA. Os incluídos agora não foram homologados por nós: teste no seu estado em homologação antes de usar em produção.
- **Endereços corrigidos.** QR Code de GO e consulta por chave de GO, SP e RJ passam a usar os textos vigentes.

### Changed: "Notas" em uma tela só
- **Uma lista.** NFS-e, NF-e e NFC-e ficam em `/app/invoices`, com as abas Todas, Serviço, Produto e Balcão (a aba vai na URL) e os filtros Situação, Origem e, em "Mais filtros", Empresa. `/app/nfe` redireciona para lá; emissão, detalhe e números pulados continuam nos mesmos endereços.
- **O que precisa de você.** Um aviso no topo soma notas rejeitadas dos últimos 30 dias, notas em revisão manual e vendas pendentes, com o botão "Resolver".
- **Nova nota.** O botão leva à página "O que você vendeu?"; com um só tipo liberado, vai direto ao formulário.
- **Menu.** "Notas de serviço" e "Notas de produto" viram um item, "Notas".
- **API.** `GET /invoices?type=all` passa a trazer `customerName`, `description`, `itemCount`, `scheduledFor`, `portalFlag`, `errorCode` e `errorMessage`, e aceita `origin=integration|schedule|import`.

### Changed: emissão e detalhe da nota de serviço no painel
- A nova nota de serviço fica em duas colunas, com o formulário em "Para quem", "Qual serviço" e "Mais opções" e, ao lado, "Confira a nota" com o aviso do ambiente; no celular, uma barra fixa traz o cliente, o valor e "Emitir nota". Os erros aparecem junto de cada campo depois de tentar emitir. Se a conexão falhar, "Tentar de novo" reenvia a mesma nota com a mesma chave. O conteúdo enviado à API não mudou.
- O detalhe da nota começa pelo resultado (autorizada, rejeitada, na fila ou cancelada), seguido dos dados, do histórico com os avisos (recolhido) e, no fim, de substituir ou cancelar.

### Changed: tela Início e primeiro acesso do painel
- **Precisa de você.** Nota rejeitada, vendas esperando e plano acabando ficam em um só cartão, cada um com um botão; aparecem três e o resto em "Ver todas". O código técnico do erro não é mais exibido ali.
- **Notas autorizadas.** Os quatro cartões de números e o gráfico grande dão lugar a um total com barras por dia, em 7 ou 30 dias.
- **Últimas notas.** Tabela com situação, valor, quando e a ação de corrigir ou repetir; no celular, lista.
- **Primeiro acesso.** Enquanto a conta não tem nenhuma nota, o Início mostra os quatro passos até a primeira, no lugar da faixa de progresso.

### Added: o que falam da Corvo na página inicial
- Entre a seção da IA e os planos, três falas sobre a Corvo (em inglês, com a indicação de tradução) e três números: notas processadas em testes, estrelas no GitHub e linguagens com biblioteca, com link para o código. As estrelas são lidas pelo servidor, sem chave, com cache de um dia; se o GitHub não responder, a página usa um valor fixado no código.

### Changed: navegação da página inicial
- "Qual é o seu caso?" passa a vir logo depois da faixa de plataformas; no celular, cada caso é uma linha com seta. Também no celular, uma barra fixa com "Começar grátis" aparece depois que o botão do topo sai da tela, some no fim da página e não aparece enquanto o aviso de cookies está aberto. As perguntas frequentes começam recolhidas, com a primeira aberta.

### Changed: cartões de plano do site
- Na página inicial e em `/pricing`, a aba anual vem primeiro e já marcada, e a calculadora de notas abre no preço anual. Cada cartão mostra o preço por nota e a lista do que está incluso; no anual, também o preço mensal riscado e quanto se economiza por ano; no mensal, o preço por mês do anual. A cobrança aparece embaixo do botão.

### Added: páginas Vendas online e Desenvolvedores
- Duas páginas públicas novas, em pt e en: `/online-sales` e `/developers`. O menu, o rodapé e a página inicial passam a apontar para elas; `/integrations`, `/docs` e `/api-docs` continuam nos mesmos endereços.

### Changed: páginas de IA e de contadores
- `/ai` e `/accountants` foram refeitas com os blocos da nova página inicial, no mesmo endereço. A página de IA traz exemplos de pedidos e o passo a passo para conectar, com botão de copiar; a de contadores mostra a coluna do programa de indicação só com o programa ligado.

### Changed: páginas de preços e de parceiros
- `/pricing` e `/referrals` passam a usar os blocos da nova página inicial, nos mesmos endereços. Preços ganhou uma calculadora de notas por mês; Parceiros, um simulador de comissão.

### Changed: nova página inicial do site
- A página inicial foi refeita em blocos compartilhados (`web/components/site`), com menu e rodapé novos em todas as páginas públicas que os usam.
- As páginas públicas passam a carregar Instrument Sans e JetBrains Mono (OFL), servidas pelo próprio site. Na página inicial, três passos e planos ficam lado a lado no computador.
- A pergunta sobre os tipos de nota não mostra mais o nome de uma variável de ambiente e só diz que NF-e e NFC-e estão em teste quando a API da instalação responde.

### Changed: fluxo dos agentes no MCP (quebra compatibilidade)
- **Agentes que hoje emitem em uma chamada só passam a precisar de duas em conexões live.** `nfse_issue` (NFS-e, NF-e, NFC-e, agendada e recorrente), `nfse_repeat`, `nfe_repeat`, `nfe_correct`, `nfse_review`, `schedule_update`, `schedule_resume` e `schedule_cancel` devolvem primeiro uma prévia com `confirmation_token`; só executam ao receber os mesmos argumentos, `confirm: true` e o token. O mesmo vale para `certificate_upload` quando substitui o certificado de uma empresa e para `nfse_email_resend` a um endereço diferente do que está na nota. `schedule_pause` é direto. Conexões de teste continuam diretas.
- **A confirmação vale para a prévia mostrada.** Em todas as ferramentas com confirmação, envie `confirm: true` com o `confirmation_token` da prévia: o token é de uso único, dura 10 minutos e vale só para a mesma conexão, workspace, ambiente, ferramenta e argumentos. A confirmação vale para o conteúdo da prévia: se dados, padrões da empresa ou a data mudarem, volta uma prévia nova. Repetir uma confirmação já executada devolve o resultado da primeira; sem resultado gravado, a resposta é `in_progress` ou `result_unknown`, sem token novo. Sem Redis, nada é confirmado.
- **Prévia completa.** Tomador com e-mail e endereço, pedido, observações, comércio exterior, retenções, identificador externo, envio de e-mail, pagamentos e intermediário.
- **Sem emissão em dobro.** Em live, sem `idempotency_key`, a Corvo deriva uma da confirmação.
- **Sessão do MCP.** O refresh token é trocado uma vez; reenviar o anterior depois de 30 segundos revoga a conexão. Revogar com um refresh token recém-trocado também revoga a conexão. A conexão dura no máximo 180 dias desde a autorização (as que já existem ganham pelo menos 30 dias a partir da atualização). Há uma migration (`HardenMcpRefreshSessions`), com `down`.
- **Erros do MCP.** Recusas esperadas continuam legíveis; falhas inesperadas viram uma mensagem genérica com id de correlação, e o detalhe fica no log.

### Added
- **Apagar workspace e conta.** Em Configurações, o dono apaga o workspace e cada pessoa apaga a própria conta, confirmando com o nome do workspace e um código por e-mail. O workspace fica só para consulta e download; a renovação do plano é cancelada, agendamentos e integrações são pausados e chaves de API e conexões MCP são revogadas. Depois de `ACCOUNT_DELETION_DAYS` (padrão 30) o worker apaga arquivos e dados, inclusive notas, XML e PDF. Dá para desfazer dentro do prazo. A migration adiciona colunas em `tenants` e `auth_users`, as tabelas `retained_payments` e `deletion_notices` e um gatilho que recusa nota nova em workspace marcado.
- **Indicação, workspaces e equipe no MCP.** Novas ferramentas `referral_summary`, `referral_list`, `referral_link_create`, `referral_payout_code`, `referral_payout_request`, `workspace_list`, `workspace_create`, `workspace_rename`, `team_list`, `team_invite`, `team_member_role_update`, `team_member_remove` e `team_invitation_cancel`, atrás dos escopos novos `referral:read`, `referral:write`, `workspace:read` e `workspace:manage`. Eles só aparecem no consentimento quando o cliente pede, vêm desmarcados e não são dados a conexões existentes. Mudanças passam por prévia e confirmação (também em teste), e o saque pede o código enviado por e-mail. As ferramentas de indicação só existem com `REFERRAL_ENABLED`. As rotas HTTP continuam recusando chave de API.
- **Papel "Só consulta" e troca de papel.** O novo papel `viewer` vê empresas, notas, documentos, saldo de créditos e plano, sem emitir, alterar, ver pagamentos e dados de cobrança, chaves de API, certificados ou a equipe. O admin troca o papel de um membro na tela de equipe (`PATCH /v1/auth/members/{id}`), que mostra o que cada papel pode fazer; o dono não pode ser rebaixado, ninguém muda o próprio papel e o workspace nunca fica sem admin. A troca vale na requisição seguinte: as chaves de API criadas pela pessoa ficam limitadas ao novo papel (quem vira "Só consulta" tem as chaves revogadas), as conexões MCP dela precisam ser autorizadas de novo e os convites que ela deixou pendentes são cancelados, como na remoção. Quem é "Só consulta" pode conectar um assistente só com a leitura. Nova permissão `billing.payments.view` (admin, desenvolvedor e financeiro).
- **Vários workspaces por conta.** Quem é dono de um workspace com plano pago ativo pode criar outros (em self-hosted, sem exigência de plano), cada um com empresas, notas, equipe, plano e créditos próprios; o novo começa sem plano pago e sem as notas de boas-vindas. O seletor fica sempre no topo do painel, com "Criar workspace", e o nome é editável nas configurações. Cada workspace tem um dono, que não pode ser removido nem rebaixado. O seletor mostra se a pessoa é dona ou convidada e, para dona, se o plano está ativo; o convite e, para quem participa de mais de um, o resumo semanal dizem o nome do workspace. Um workspace adicional só recebe o resumo com empresa cadastrada e notas na semana. Quem perde o acesso ao workspace aberto volta para outro dos seus. Novas rotas `POST /v1/workspaces` e `PATCH /v1/workspaces/current` (só sessão do painel); a migration adiciona `name`, `owner_user_id` e `creation_key` a `tenants` e cria, com `CONCURRENTLY`, um índice em `nfse_invoices`.
- **Workspaces com o mesmo CNPJ.** Cada um numera a DPS por conta própria: quando o número já foi usado, a nota sai com o próximo livre, e cada NFS-e pertence a uma só nota.
- **Programa de indicação (API, só nuvem, desligado por padrão).** Quem indica a Corvo recebe comissão sobre o que a pessoa indicada paga, por um prazo, e pede o saque por Pix; o pagamento é feito à mão e registrado no admin. Ligue com `REFERRAL_ENABLED=true`; taxas e prazos ficam em `REFERRAL_*` (ver `api/.env.example`), no lugar das três variáveis `REFERRAL_*_PERCENT` antigas, que não eram usadas. As comissões são gravadas pelo worker. Estorno e contestação reduzem ou cancelam a comissão. A comissão é da pessoa: vale o que for pago em qualquer workspace de que a pessoa indicada seja dona, com o percentual da primeira mensalidade uma vez só; o que ela paga ou faz como membro do workspace de outra pessoa não conta.
- **Indique e ganhe no painel.** Link de indicação (`/r/<código>`), aceite dos termos ao copiar, saldos, comissões, pedido de saque por Pix e a tela de saques no admin. O link guarda um cookie próprio (`corvo_ref`), citado no Aviso de Privacidade.
- **Página pública do programa de indicação** (`/referrals`) e termos do programa (`/referral-terms`), com os valores das regras vigentes. Com o programa desligado, as duas respondem 404 e saem do rodapé, do sitemap e do llms.txt.
- **Login: selo "Último usado".** A tela de entrar mostra qual forma (Google, GitHub ou código por e-mail) funcionou da última vez naquele navegador e, sem `?mode=` no endereço, abre na aba Entrar. O navegador guarda só o nome da forma, nunca e-mail, nome, id ou token.
- **Completar a venda escolhendo um cliente do cadastro.** Na tela de completar dados de uma venda de integração, uma busca no cadastro de clientes (nome, CPF/CNPJ ou e-mail) preenche o formulário com um clique, e a tela avisa que a Corvo vai lembrar o cliente para as próximas cobranças da assinatura. A busca de `GET /v1/customers?search=` (e da ferramenta MCP `customer_list`) passa a achar também por parte do e-mail, e o detalhe da venda (`integrationOperations_get`) ganha `remembersCustomer`.
- **Woovi: ler o pagador da parcela do Pix Automático na API.** Nova credencial opcional `appId` (o AppID da Woovi, só leitura): quando o aviso da parcela chega sem pagador, a Corvo consulta `GET /api/v1/transaction/{endToEndId}` e usa o CPF/CNPJ que a Woovi devolve; sem a chave, com erro (401, tempo esgotado) ou sem documento, a venda segue como antes (memória do cliente da assinatura, e-mail ou espera pelos dados).
- **Integrações lembram o cliente da assinatura.** Quando o aviso de pagamento não traz o CPF/CNPJ (a parcela do Pix Automático da Woovi), a venda espera os dados uma única vez: ao emitir, a Corvo grava qual cliente é dono daquela assinatura (tabela `integration_customer_links`, por workspace, conexão e ambiente; vale o último confirmado) e as próximas parcelas saem sozinhas, completando nome e e-mail pelo cadastro. Se o e-mail da cobrança for diferente do lembrado, a venda para em `customer_memory_mismatch`. Sem lembrança, a Corvo procura no cadastro um único cliente com o mesmo e-mail (zero ou mais de um continua pedindo os dados). Ao gravar uma ligação nova, as vendas antigas da mesma assinatura paradas por `customer_tax_id_missing` são reavaliadas.
- **Vigia de negócio por e-mail.** Uma vez por hora (minuto 15) o worker procura problemas que nenhum erro técnico denuncia: Pix pendente que não liberou o plano, falha ao abrir pagamento, assinatura ativa com pagamento vencido, avisos de webhook e integrações com falha, notas travadas, taxa de rejeição alta, fila de emissão parada e certificado perto de vencer. Cada problema é guardado (`monitor_findings`), e os urgentes são avisados por e-mail ao abrir e como resolvidos quando somem. Desligada por padrão: `MONITOR_ENABLED`, `MONITOR_ALERT_EMAILS` e os limites `MONITOR_*`. As checagens de cobrança só rodam com cobrança ligada.
- **Comércio exterior na NFS-e (corrige o E0330).** Toda nota com tomador no exterior era recusada pela Sefin com E0330 por falta do grupo `serv/comExt` da DPS (#462). `POST /v1/invoices` e `POST /v1/invoices/calculate` aceitam `service.foreignTrade` (nas ferramentas MCP `nfse_issue`, `nfse_issue_batch` e `nfse_calculate`, `foreign_trade`) e respondem `422` em português, antes de enfileirar, quando `customer.foreign` vem sem o bloco. A Corvo não define sozinha a exportação (`tribISSQN` 3).
- **Teto anual do MEI (R$ 81.000).** A empresa MEI vê no painel quanto do teto do ano já usou (barra, status e a conta por origem) e é avisada quando uma nota nova passaria do teto, sem nunca bloquear a emissão. O faturamento do ano (calendário, fuso de São Paulo, só ambiente real) soma: as notas emitidas pelo Corvo (NFS-e, NF-e e NFC-e autorizadas e não canceladas), as NFS-e emitidas fora do Corvo que o portal nacional mostra (menos as que o portal cancelou) e o valor "faturado fora da Corvo" que o MEI informa. NF-e e NFC-e de outros sistemas só entram se informadas, porque a SEFAZ não lista as notas de um CNPJ emitidas em outro lugar. No ano em que a empresa abriu o teto é proporcional (R$ 6.750 por mês, mês de abertura inteiro; sem data de abertura vale o teto cheio). Até 20% acima (R$ 97.200) o MEI paga imposto sobre o excesso e vira ME no ano seguinte; acima disso a exclusão vale desde janeiro. Novas rotas `GET /v1/companies/{id}/mei-limit` e `PUT /v1/companies/{id}/mei-limit/manual-revenue`, avisos `MEI_LIMIT_EXCEEDED` e `MEI_LIMIT_TOLERANCE_EXCEEDED` em `calculate`, `validate` e na emissão, ferramentas MCP `mei_limit_get` e `mei_limit_set_manual_revenue`, campo `openingDate` na empresa (vem da consulta do CNPJ e pode ser editado) e a chave `MEI_ANNUAL_LIMIT` (padrão 81000). O worker manda um e-mail aos administradores quando o ano chega a 80% e outro quando passa de 100%, uma vez por empresa e ano (tabela `mei_limit_notices`).
- **Contrato 0.4.0 da API pública.** `info.version` do OpenAPI vai de `0.3.0` para `0.4.0`, com 113 operações (eram 94 no arquivo publicado da 0.3.0; 13 `operationId` novos). Tudo é aditivo e nada da NFS-e mudou. O que entra: NF-e e NFC-e em `/v1/invoices` pelo `type`; cálculo de impostos do produto (`POST /v1/invoices/calculate` com `type` `nfe` ou `nfce`); validação (`POST /v1/invoices/validate`); carta de correção; inutilização e buracos de numeração; configurações de NF-e da empresa (`/companies/{id}/nfe-settings`); eventos fiscais na linha do tempo da nota; reenvio, sincronização e descarte de nota rejeitada; `GET /v1/invoices/external/{externalId}` e o filtro `externalId` para todos os tipos; favoritos de produto (`kind: "product"`). A lista completa está em `docs/openapi/CHANGELOG.md`.
- **Cálculo fiscal de produto (NF-e e NFC-e, Simples Nacional).** `POST /v1/invoices/calculate` aceita `type: "nfe"` ou `"nfce"` e devolve, por item e no total, o valor aproximado dos tributos (Lei 12.741/2012, tabela IBPT do estado do emitente), o crédito do CSOSN 101 e o grupo IBS/CBS (nulo enquanto a NF-e não o exigir). A mesma conta roda na emissão e preenche `vTotTrib` (item e total), `pCredSN`/`vCredICMSSN`, o ICMSSN500 informativo e a frase "Val Aprox Tributos R$ X (Y%) Fonte: IBPT" no DANFE e no DANFCE; o que o cliente envia vale mais. Novo campo `pCredSN` nas configurações de NF-e da empresa (obrigatório para o CSOSN 101); o CSOSN 101 e o 500 passam a ser aceitos. A ferramenta MCP `nfse_calculate` ganhou `type`. A tabela IBPT vem de arquivos por UF gerados por `scripts/update-ibpt.mjs`; sem tabela (ou sem o NCM), o valor aproximado é omitido com um aviso, nunca chutado. Resposta de `GET /v1/invoices/{id}` ganhou `items[].fiscal` (aditivo).
- **Achar a nota pela sua própria referência (`externalId`).** `GET /v1/invoices/external/{externalId}` devolve a nota (NFS-e, NF-e ou NFC-e) no mesmo formato de `GET /v1/invoices/{id}`; sem nota é `404`, e como o `externalId` não é único, com mais de uma é `409 EXTERNAL_ID_AMBIGUOUS` com a lista em `details` (um item por nota: `id`, `type`, `status`, `createdAt`). O filtro `externalId` (exato) de `GET /v1/invoices` agora vale também para `type=nfe`, `nfce` e `all`. No MCP, `nfse_list` aceita `external_id` e `nfse_get` aceita `external_id` no lugar de `invoice_id`. Dois índices novos (`nfse_invoices` e `nfe_documents`, por cliente e `external_id`) deixam a busca rápida.
- **NFC-e (venda ao consumidor), em teste.** A nota do balcão (modelo 65) pelas mesmas rotas `/v1/invoices` com `type: "nfce"`, no painel ("Venda ao consumidor"), no MCP e nas docs. QR Code v3, sem CSC; DANFCE em 80 mm e A4; cancelamento em até 30 minutos; sem carta de correção. Liberação própria por cliente, só em homologação e começando por SP.
- **Spreadsheet import.** Upload a CSV or Excel file, review the rows, fix the ones with problems and issue hundreds of invoices with live counters. Available in the dashboard, in the API (`/v1/imports`) and through MCP (`import_*` tools). Invoices that wait for credits can be issued again after a top-up (#133).
- **Scheduled and recurring invoices** with weekly, biweekly and monthly schedules, an e-mail on failures and MCP tools (#125).
- **Onboarding** for new accounts, step by step, in production (#130).
- Continue the DPS numbering of an existing company by informing the last number issued (#129).
- Test environment issues on the national Sefin's restricted production with the company certificate (#126).
- Stable API error codes, with texts in English and Portuguese (#127, #128).
- Stripe promotion codes at checkout (#136).
- **Limpeza das notas de teste.** A limpeza diária do worker agora apaga as notas do ambiente de teste (NFS-e, NF-e e NFC-e) já autorizadas, canceladas, rejeitadas ou com falha e mais velhas que `TEST_INVOICE_RETENTION_DAYS` dias (padrão 30), junto com eventos, histórico, itens, mensagens da fila, links de download, avisos de webhook e os arquivos PDF/XML. Nota em andamento, com mensagem pendente ou do ambiente real nunca é apagada, e a numeração não volta. Vale a mesma chave `DATA_RETENTION_ENABLED`: desligada, só conta e registra (`event=data_retention`).

### Changed
- **Menu lateral em grupos.** "Visão geral" passa a se chamar Início; os itens vêm sem grupo, "Para desenvolvedores" e "Conta", com rótulos curtos e alvos de 44px.
- **Barra do topo.** Workspace à esquerda; ambiente (Teste em amarelo, Produção em verde) e menu da pessoa à direita, com idioma, documentação, suporte e Sair.
- **Celular.** Barra fixa embaixo com Início, Notas, Nova nota, Clientes e Menu; o ambiente atual aparece escrito no topo.
- **Vigia de negócio com menos e-mails repetidos.** Problemas urgentes avisam uma vez e de novo quando resolvidos. Certificado vencendo e venda de integração precisando de atenção passam para um único resumo diário (a partir das 9h de São Paulo), cada um uma só vez e sem e-mail de resolvido. `MONITOR_REPEAT_HOURS` vale só para os urgentes e o padrão passa de `6` para `0` (não repetir): quem definiu a variável à mão precisa mudar para `0`.
- **E-mails de nota fiscal (NFS-e, NF-e e NFC-e) sem anexos.** Em vez do PDF e do XML anexados, o e-mail traz só os botões "Baixar PDF" e "Baixar XML", que baixam o arquivo direto, por um link permanente servido só pelo domínio da API (`/d/<token>/pdf` e `/d/<token>/xml`, fora de `/v1`, sem login e fora da especificação OpenAPI; não há tela intermediária, e o antigo `/d/<token>` de e-mails já enviados leva ao PDF). Reenviar o e-mail reaproveita o mesmo link; `POST /v1/invoices/{id}/email` aceita `regenerateLink: true` para trocá-lo (o link antigo passa a responder "Link inválido ou substituído"). Nota cancelada responde "Esta nota foi cancelada." e não oferece download. O token do link não aparece mais no log de acesso da API. Em self-hosted, `PUBLIC_API_URL` precisa estar acessível a quem recebe a nota.
- **MCP: ações grandes pedem confirmação.** `import_emit`, `nfse_issue_batch`, `nfse_cancel`, `nfse_substitute`, `nfe_inutilize`, `customer_delete` e `credits_purchase` só mostram uma prévia até a chamada trazer `confirm: true` (muda para quem chama essas ferramentas direto). Todas as ferramentas agora informam se só leem ou se são destrutivas (anotações do MCP).
- **NFC-e: a contingência off-line agora é sempre automática.** Com a SEFAZ fora do alcance, a NFC-e sai off-line sozinha; não há mais o que ligar. O campo `nfceAutoOffline` de `PUT /v1/companies/:id/nfe-settings` continua sendo aceito, mas está obsoleto e é ignorado.
- **Tela da empresa:** a Inscrição estadual aparece no resumo, o bloco de NF-e/NFC-e vem logo depois do certificado, avisos da SEFAZ não aparecem mais junto do "Tudo certo", os campos de série não têm mais as setinhas, e ao criar a empresa dá para já informar os dados de nota de produto.
- Transactional e-mails are built in code, with no templates to maintain in the e-mail provider's dashboard (#131).
- Payment integrations documentation restored, with the API reference and permissions (#139).

### Fixed
- **Campos do painel.** Campos da emissão de NFS-e, do agendamento e da repetição de NF-e que apareciam sem borda, fundo nem altura mínima voltam a ter caixa, e o ícone dos campos de data fica visível no fundo escuro.
- **Fonte do painel e do login.** As telas passam a carregar Instrument Sans e JetBrains Mono, como o site, em vez das fontes do sistema.
- Consultas do encerramento de conexões MCP e de convites passam a usar o schema configurado (`DB_SCHEMA`).
- `GET /v1/imports/{id}/errors.csv` de uma importação que não existe responde `404` (antes, `400` sem corpo).
- **Resumo semanal: remetente e nova tentativa.** `WEEKLY_SUMMARY_FROM` passa a ser opcional e, sem ela, o resumo sai de `EMAIL_FROM` (quem quer um remetente próprio precisa definir a variável). Quando o envio falha de vez, o registro da semana é liberado e a execução das 18h tenta de novo, só para quem não recebeu. A falha definitiva de um e-mail da fila `email` passa a gerar um log de erro estruturado (`email_job_failed`).
- **Nota em revisão manual agora tem fim.** NF-e e NFC-e em `manual_review` passam a ser consultadas na SEFAZ pela chave a cada 30 minutos (antes ninguém olhava) e seguem o que a SEFAZ responder (autorizada, denegada ou cancelada). A NFS-e continua sendo consultada, e as notas com mais de 30 dias agora são consultadas uma vez por dia em vez de nunca mais. Depois de `MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS` (24) horas em revisão, se o governo confirmar que a nota não existe (NFS-e: DPS nunca registrado; NF-e/NFC-e: cStat 217), a nota é encerrada como rejeitada com o crédito devolvido, uma vez só. Qualquer resposta que não seja decisiva não muda nada, e a consulta nunca reenvia nem duplica a nota. Notas do ambiente real que continuam em revisão avisam os administradores do workspace e `OPS_ALERT_EMAILS` por e-mail, com 3 dias e perto do limite de 30 (novas chaves `MANUAL_REVIEW_AUTO_DISCARD_AFTER_HOURS`, `MANUAL_REVIEW_SWEEP_PER_TENANT`, `MANUAL_REVIEW_WARN_ENABLED`, `MANUAL_REVIEW_WARN_FIRST_DAYS` e `MANUAL_REVIEW_WARN_LAST_BEFORE_MAX_DAYS`).
- **NF-e/NFC-e (auditoria):** o assunto do e-mail de NF-e e NFC-e agora fica numa linha só e o nome da empresa não aceita mais quebra de linha; cancelar de novo uma nota que a SEFAZ já cancelou (573 ou 218) consulta a nota em vez de voltá-la para autorizada (e "Sincronizar" corrige as que já voltaram); sincronizar não reenvia mais uma nota de produção com `NFE_PRODUCTION_ENABLED` desligado; a inutilização aceita no máximo 1000 números por pedido e a faixa não pode começar mais de 1000 acima do último número usado (`INUTILIZATION_RANGE_TOO_LARGE`, `INUTILIZATION_RANGE_TOO_FAR`; ajustável por `NFE_INUTILIZATION_MAX_RANGE` e `NFE_INUTILIZATION_MAX_AHEAD`); `GET /companies/{id}/nfe-settings?check=sefaz` repete a resposta por 1 minuto (10 minutos após um 656) e tem limite por minuto.
- **Pagamentos: valor cobrado, estornos e entrega.** O cartão agora só libera notas ou plano se o Stripe cobrou em reais e o valor confere (notas avulsas: preço exato; plano anual: no mínimo 50% do preço, por causa dos cupons); senão o pagamento fica em `mismatch` e a equipe é avisada por `OPS_ALERT_EMAILS`. Estorno (`charge.refunded`) e contestação (`charge.dispute.created`) do Stripe retiram as notas avulsas ainda não usadas, sem deixar o saldo negativo, e deixam o plano anual para revisão manual, com aviso à equipe e registro em "Atividade". O Pix (Woovi) marca como pago e entrega as notas na mesma transação, então uma queda no meio não deixa pagamento pago sem crédito. Ative `charge.refunded` e `charge.dispute.created` nos eventos do webhook do Stripe.
- CI: Docker build without the production-only Meta Pixel guard, API lint and the security scans (#139, #140).
