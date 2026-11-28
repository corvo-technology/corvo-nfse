# Changelog

All notable changes to Corvo NFS-e. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
There are no tagged releases yet: the maintained version is the current code on `main`.

## Unreleased

### Added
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
- **E-mails de nota fiscal (NFS-e, NF-e e NFC-e) sem anexos.** Em vez do PDF e do XML anexados, o e-mail traz só os botões "Baixar PDF" e "Baixar XML", que baixam o arquivo direto, por um link permanente servido só pelo domínio da API (`/d/<token>/pdf` e `/d/<token>/xml`, fora de `/v1`, sem login e fora da especificação OpenAPI; não há tela intermediária, e o antigo `/d/<token>` de e-mails já enviados leva ao PDF). Reenviar o e-mail reaproveita o mesmo link; `POST /v1/invoices/{id}/email` aceita `regenerateLink: true` para trocá-lo (o link antigo passa a responder "Link inválido ou substituído"). Nota cancelada responde "Esta nota foi cancelada." e não oferece download. O token do link não aparece mais no log de acesso da API. Em self-hosted, `PUBLIC_API_URL` precisa estar acessível a quem recebe a nota.
- **MCP: ações grandes pedem confirmação.** `import_emit`, `nfse_issue_batch`, `nfse_cancel`, `nfse_substitute`, `nfe_inutilize`, `customer_delete` e `credits_purchase` só mostram uma prévia até a chamada trazer `confirm: true` (muda para quem chama essas ferramentas direto). Todas as ferramentas agora informam se só leem ou se são destrutivas (anotações do MCP).
- **NFC-e: a contingência off-line agora é sempre automática.** Com a SEFAZ fora do alcance, a NFC-e sai off-line sozinha; não há mais o que ligar. O campo `nfceAutoOffline` de `PUT /v1/companies/:id/nfe-settings` continua sendo aceito, mas está obsoleto e é ignorado.
- **Tela da empresa:** a Inscrição estadual aparece no resumo, o bloco de NF-e/NFC-e vem logo depois do certificado, avisos da SEFAZ não aparecem mais junto do "Tudo certo", os campos de série não têm mais as setinhas, e ao criar a empresa dá para já informar os dados de nota de produto.
- Transactional e-mails are built in code, with no templates to maintain in the e-mail provider's dashboard (#131).
- Payment integrations documentation restored, with the API reference and permissions (#139).

### Fixed
- **NF-e/NFC-e (auditoria):** o assunto do e-mail de NF-e e NFC-e agora fica numa linha só e o nome da empresa não aceita mais quebra de linha; cancelar de novo uma nota que a SEFAZ já cancelou (573 ou 218) consulta a nota em vez de voltá-la para autorizada (e "Sincronizar" corrige as que já voltaram); sincronizar não reenvia mais uma nota de produção com `NFE_PRODUCTION_ENABLED` desligado; a inutilização aceita no máximo 1000 números por pedido e a faixa não pode começar mais de 1000 acima do último número usado (`INUTILIZATION_RANGE_TOO_LARGE`, `INUTILIZATION_RANGE_TOO_FAR`; ajustável por `NFE_INUTILIZATION_MAX_RANGE` e `NFE_INUTILIZATION_MAX_AHEAD`); `GET /companies/{id}/nfe-settings?check=sefaz` repete a resposta por 1 minuto (10 minutos após um 656) e tem limite por minuto.
- **Pagamentos: valor cobrado, estornos e entrega.** O cartão agora só libera notas ou plano se o Stripe cobrou em reais e o valor confere (notas avulsas: preço exato; plano anual: no mínimo 50% do preço, por causa dos cupons); senão o pagamento fica em `mismatch` e a equipe é avisada por `OPS_ALERT_EMAILS`. Estorno (`charge.refunded`) e contestação (`charge.dispute.created`) do Stripe retiram as notas avulsas ainda não usadas, sem deixar o saldo negativo, e deixam o plano anual para revisão manual, com aviso à equipe e registro em "Atividade". O Pix (Woovi) marca como pago e entrega as notas na mesma transação, então uma queda no meio não deixa pagamento pago sem crédito. Ative `charge.refunded` e `charge.dispute.created` nos eventos do webhook do Stripe.
- CI: Docker build without the production-only Meta Pixel guard, API lint and the security scans (#139, #140).
