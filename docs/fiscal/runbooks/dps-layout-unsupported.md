# Runbook: layout/DPS não suportado (`DPS_LAYOUT_UNSUPPORTED`, `DPS_SCHEMA_VALIDATION_FAILED`)

**Sintoma.** Invoice `rejected` com `lastErrorCode` `DPS_LAYOUT_UNSUPPORTED` ou `DPS_SCHEMA_VALIDATION_FAILED` e webhook `nfse.invoice.rejected`; métrica `corvo.fiscal.dps.validation.failed.total{code}`. Nenhuma transmissão à Sefin acontece nesses casos.

**O que cada código significa.**
- `DPS_LAYOUT_UNSUPPORTED`: o layout configurado em `FISCAL_DPS_LAYOUT` não está no registro de layouts implantados (`rtc-v1.01` tem status `in_production`; `nt009-r1`, `restricted_and_scheduled`, pois o XSD de produção ainda não foi publicado), ou está publicado mas ainda não implantado. O layout `nt009-r1` (NT 009 release 1, XSD de Produção Restrita 20261020) na seleção explícita só é aceito com `NFSE_SEFIN_ENVIRONMENT=restricted`: a API não sobe com `FISCAL_DPS_LAYOUT=nt009-r1` apontando para produção, e o `DpsBuilder` recusa (`details.reason = restricted_environment_only`) uma nota `live` destinada à produção nessa seleção explícita. Os códigos 99.02.01, 99.03.01 a 99.03.05 e 99.04.01 só existem nesse layout (`details.reason = layout_without_event` no layout atual). O leiaute 1.04.01 é suportado como release 1 (XSD Produção Restrita 20261020); releases 2/3 não são suportadas.
- `DPS_SCHEMA_VALIDATION_FAILED`: a DPS montada viola o XSD (campo exigido ausente ou inválido para o cenário). `details` traz as violações (limitadas, sem dados pessoais).

**Importante.** A numeração DPS já foi reservada e persistida antes da montagem; ao rejeitar, o número fica associado à invoice (nunca é devolvido à sequência, para não reutilizar numeração).

**Diagnóstico.**
1. Valor atual: `FISCAL_DPS_LAYOUT` no ambiente do worker e `deploy/` / `.env`.
2. Versão do SDK: `yarn why open-nfse` / `api/package.json` (a versão fixada do fork `open-nfse`; veja `api/package.json`).
3. Reproduzir a validação localmente com os dados do snapshot (`invoice_fiscal_snapshots.result`) usando `DpsBuilder` e `validateDpsXml` (ver `api/src/modules/invoice/domain/fiscal/dps/`).

**Ação.**
- Layout novo publicado pelo governo: **não** edite `node_modules` nem ignore a validação XSD. Atualize `open-nfse` de forma controlada (versão fixada), atualize o registro em `dps-layout.ts` com status e política de ambiente/data compatíveis com o pacote disponível, rode `yarn test` e `yarn test:fiscal:integration` e só então altere `FISCAL_DPS_LAYOUT`.
- Violação de XSD por campo opcional não preenchido: o `DpsBuilder` não preenche por suposição. Levar o caso à revisão fiscal; a decisão sobre o dado vira regra no builder, com teste.
- Invoices já rejeitadas não são reprocessadas: o cliente cria uma nova invoice após a correção.

**Seleção por ambiente/data.** O padrão é `FISCAL_DPS_LAYOUT=auto`; `rtc-v1.01` (NT 004) continua disponível de forma explícita. A seleção explícita `nt009-r1` continua restrita a `NFSE_SEFIN_ENVIRONMENT=restricted`. Com `FISCAL_DPS_LAYOUT=auto`, Produção Restrita usa `nt009-r1`; produção usa `rtc-v1.01` até o instante `FISCAL_NT009_CUTOVER_AT` (ISO-8601 com offset; padrão `2026-12-07T00:00:00-03:00`). A partir desse instante, inclusive, produção usa `nt009-r1`. A decisão usa o `dhEmi` de cada DPS, inclusive em processos que atravessam a virada. Essa é a exceção à recusa de NT 009 para notas live destinadas à produção. O XSD de produção NT 009 ainda não foi publicado; conferir a compatibilidade do pacote oficial antes do corte.

**Notas de teste.** Uma nota emitida com chave `test` vai sempre para a Produção Restrita (`tpAmb=2`, sem validade fiscal), assinada com o certificado da empresa cadastrada no ambiente de teste; por isso, em `FISCAL_DPS_LAYOUT=auto` ela sai no `nt009-r1`. `NFSE_TEST_PROVIDER=fake` mantém o simulador em processo: nada vai à Receita e não precisa de certificado. Com o padrão `sefin`, sem certificado ativo no ambiente de teste a API recusa a nota antes de enfileirar. **Desde 01/12/2026 a Produção Restrita rejeita o `rtc-v1.01` (`E1235`)**: com `FISCAL_DPS_LAYOUT=rtc-v1.01` fixo, as notas de teste enviadas à Sefin são rejeitadas. A configuração recomendada para quem emite teste na Sefin é `FISCAL_DPS_LAYOUT=auto` com um `FISCAL_NT009_CUTOVER_AT` escolhido de propósito.

**Rollback.** Defina `FISCAL_DPS_LAYOUT=rtc-v1.01` ou adie `FISCAL_NT009_CUTOVER_AT`. Ambas as opções usam somente configuração de ambiente, sem deploy de código; aplique o ambiente atualizado aos processos.

**Pendência.** `vAjusteBCIBSCBSComExt` não está implementado, pois está ausente do pacote 20261020. A implementação fica pendente para a release 2 / XSD de produção.
