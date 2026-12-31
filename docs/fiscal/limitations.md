# Limitações fiscais e cenários não homologados

Este documento lista o que o Corvo ainda **não cobre** ou **não homologou**. As seções 1 a 6 são da NFS-e (FiscalEngine); a seção 7 é a NF-e e a NFC-e. Os "Planos" e "Specs" citados nas seções antigas são etapas de construção já entregues; o que vale é o que está escrito em cada linha.

Este documento registra, de forma explícita, o que **ainda não foi homologado**
neste estágio e quais decisões seguem pendentes de confirmação humana. A
emissão de teste (`corvo_test_`) já autoriza notas na **Produção Restrita** da
NFS-e todos os dias (com `NFSE_TEST_PROVIDER=sefin`, o padrão); o que segue sem
registro são os cenários fiscais listados abaixo e a **Calculadora RTC oficial**
como validação fim a fim.

## 1. Cenários bloqueados / não exercitados de ponta a ponta

| Cenário | Situação | Motivo |
| --- | --- | --- |
| **IBS/CBS no regime regular (2026), modo `block`** | Bloqueado por design | O adaptador real da Calculadora RTC (Spec 3) existe, mas só é ligado quando `RTC_CALCULATOR_URL` está configurada. Sem ela a porta fica em `UnconfiguredRtcCalculator`, que devolve `TAX_CALCULATION_UNAVAILABLE` e, em modo `block`, a emissão é recusada. |
| **Simples Nacional em 2027 (opção pelo regime regular)** | Regra carregada; cálculo de valores bloqueado | A data da opção pelo regime regular (`simples.ibscbs-effective`, 01/01/2027) está carregada e a estratégia do Simples já a trata (IBS/CBS ficam `REQUIRED`; o ISS segue no DAS). A Calculadora RTC 1.8.0 já tem as alíquotas nominais de 2027 (ver a limitação de competência de 2027 na seção 5.2); o cálculo para o Simples nessa opção não foi validado. O [Ato Conjunto nº 30/2026](https://www.cgibs.gov.br/upload/arquivos/202612/31111003-ato-conjunto-rfb-cgibs-30-30-12-261231-110537.pdf) adia a incidência e a cobrança para 01/03/2027; a data da opção no código não foi revista (pendência). O MEI não tem essa opção no código: sempre `NOT_APPLICABLE`. Sem a opção, Simples e MEI emitem sem destacar IBS/CBS. Com `FISCAL_SIMPLES_IBSCBS_DECLARATION=simples` (padrão `off`), a DPS do Simples ME/EPP de competência a partir de 01/03/2027 (`simples.ibscbs-declaration`, [Ato Conjunto nº 27/2026](https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf), art. 1º) declara o grupo IBSCBS sem valores; `simples-mei` inclui o MEI, que é dispensado (Resolução CGSN nº 140/2018, art. 106, § 1º, V, na Resolução CGSN nº 190/2026) de destacar os valores; o item 15.4 do FAQ da NFS-e diverge e a norma prevalece sobre o FAQ. Os campos da release 4 da NT 009 (`regApIBSCBSSN`, `cAtvSN`, `opSimpNac=4`) **não** são enviados: o [cronograma oficial](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009) a listava como "em desenvolvimento" em 31/12/2026. |
| **ISS com regime `FIXED`** | Não exercitado | O resolvedor de ISS trata `NORMAL`/`EXEMPT`; o caso `FIXED` (alíquota fixa municipal) precisa da tabela/alíquota do município e de homologação contra o município de referência. |
| **Salão-parceiro (`PARTNER_SALON`)** | `FISCAL_REVIEW_REQUIRED` | A regra do Ato Conjunto RFB/CGIBS nº 4/2026 para salões de beleza com parceiros exige conferência das alíneas/ofícios específicos. O motor marca revisão manual em vez de presumir classificação. |
| **Dedução declarada pelo emitente (`deduction`)** | Implementado, **não homologado** | O emitente informa em `deduction` um valor a abater da base do ISS. Ele vai na DPS em `vDedRed/vDR` (validada contra o schema RTC v1.01) e a base do ISS passa a ser `gross − discount − deduction`. A base das retenções federais **não** muda. O Corvo não confere se a dedução é permitida para o serviço ou município. Ver `docs/fiscal/declared-deduction.md`. |
| **Mercadorias / operação `GOODS`/`MIXED` na NFS-e** | `OPERATION_DOCUMENT_UNSUPPORTED` | A NFS-e cobre **serviços** (LC 116). Operação com mercadoria ou mista não vira NFS-e: a mercadoria é emitida como NF-e ou NFC-e (seção 7). |

## 2. O que NÃO foi homologado nesta etapa

- **Nenhum cenário** foi executado contra a **Calculadora RTC oficial** (adaptador real = Spec 3).
- **Produção Restrita:** o ambiente de teste emite e autoriza notas nela diariamente, mas os cenários fiscais desta lista (dedução, IBS/CBS com cálculo, municípios, MEI/Simples de 2027) **não** têm roteiro registrado em [`homologation.md`](homologation.md).
- Os valores de **2026** (CBS 0,9% / IBS 0,1%, dispensa de recolhimento) foram lidos das fontes oficiais (LC 214/2025 art. 343/346/348) e registrados em `docs/fiscal/rules-verification.md`, mas **não** validados fim a fim pelo sistema nacional.
- **Dedução `vDedRed/vDR`** (`deduction`): não há registro de nota com dedução enviada à **Produção Restrita**. Não se sabe se o município ou o sistema nacional aceitam a dedução sem exigir os documentos (`documentos`/`docDedRed`) nem se algum município a rejeita. Uma rejeição chega ao usuário em `lastErrorCode`/`lastErrorMessage`.
- **IBS/CBS com dedução**: a Calculadora RTC tem `vCalcDedRedIBSCBS` (locação de imóveis e serviços médicos) e `vCalcReeRepRes` (reembolso de bens de terceiros), que são hipóteses específicas; a dedução genérica `deduction` **não** é enviada a eles, então a base de IBS/CBS **não** é reduzida (conservador — nunca sub-exige). O Sefin pode calcular de outra forma.
- **Arredondamento**: a convenção interna (`HALF_UP`, 2 casas) não tem respaldo estatutário lido — é convenção de código pendente de confirmação fiscal.
- **`specificCategoryServiceCodes`** (categorias específicas do Ato Conjunto RFB/CGIBS nº 4/2026, alterado pelo nº 7/2026) ficou **vazio**: o ato define as categorias por **subitens da LC 116** (1.03, 1.05, 1.09, 16.01) e por natureza da operação (plataformas digitais, bens imateriais, condomínio, locações), não por códigos cTribNac de 6 dígitos. Efeito: todos os serviços seguem a regra **geral** a partir de 01/10/2026 (conservador — nunca sub-exige). Pendência: os subitens correspondem ao início do código de 6 dígitos (1.03 = `0103..`), mas a regra atual compara o código inteiro e não sabe se o serviço "também é sujeito ao ISS"; por isso não foi preenchida.

## 3. Decisões humanas pendentes

- **D1 — `FISCAL_IBSCBS_UNAVAILABLE_MODE`**: manter `block` (padrão atual, não emite sem IBS/CBS) ou operar em `warn`? O `warn` **não é uma saída geral**: só deixa a nota sair sem IBS/CBS quando a Calculadora RTC **não** está configurada (`RTC_CALCULATOR_URL` vazio) **e** a competência é até 31/12/2026 (tolerância da Sefin). Com a Calculadora configurada, ou com competência a partir de 01/01/2027, o `warn` não tem efeito e a nota segue o caminho do `block`. Recomendado: `block`, com a Calculadora ligada e `RTC_EXPECTED_VERSION` igual a `deploy/rtc-pinned-version.txt`. Definição de operação, não de código.
- **D2 — Aprovação de perfil fiscal em produção**: quem pode `approve` um `company_fiscal_profile` / `company_service_tax_profile` no ambiente `live` (papel/`RequirePermission`)? Hoje o fluxo existe mas o papel autorizado não está definido.
- **D3 — Categorias específicas do Ato Conjunto nº 4/2026 (alterado pelos nº 7/2026 e nº 27/2026)**: mapear os subitens 1.03, 1.05, 1.09 e 16.01 e as demais naturezas para códigos internos quando houver equivalência oficial. No regime regular, essas categorias, os bens imateriais, o condomínio e as locações começam em 01/03/2027; no Simples sem a opção pelo regime regular, tudo começa em 01/03/2027.

**Nota sobre "31/12/2026":** agora é **fonte oficial** (orientação da CGNFS-e: <https://www.gov.br/nfse/pt-br/noticias/cgnfs-e-orienta-sobre-os-prazos-para%20destaque-de-ibs-cbs-nas-notas-fiscais-de-servico>). Até 31/12/2026 a NFS-e sem o grupo IBS/CBS não é rejeitada. **Depois dessa data o comitê não definiu a regra**; por isso é preciso revisar `FISCAL_IBSCBS_UNAVAILABLE_MODE` antes do fim do ano. Lembrete: o `warn` só vale sem a Calculadora e só até 31/12/2026; depois disso não muda nada.

- **D4 — IBS/CBS com dedução**: confirmar se e como a dedução declarada também reduz a base de IBS/CBS e, se sim, em qual campo da Calculadora RTC/DPS. Hoje não reduz.

## 4. Evolução dos planos

O cálculo pré-emissão (`POST /v1/invoices/calculate`, Plano 4) reutiliza a
permissão `nfse.invoices.issue`. O adaptador RTC, o DpsBuilder com o grupo IBSCBS,
a conciliação e a validação de catálogos foram entregues no Plano 3 (seção 5).

## 5. Plano 3 / Spec 3 — Calculadora RTC, DPS e conciliação

Data: 2026-10-15 · Escopo: `feat/rtc-dps-reconciliation`.

### 5.1 Homologação contra a Sefin
- **Produção Restrita da Sefin:** as notas de teste (`corvo_test_`, `NFSE_TEST_PROVIDER=sefin`) são emitidas e autorizadas nela todos os dias, assinadas com o certificado A1 da empresa. O teste automatizado `api/test/fiscal-dps-emission.e2e-spec.ts` continua usando um transporte simulado (`MockAgent` + `NfseClientFake` do SDK): ele prova o comportamento do cliente (assinar sem transmitir, timeout ⇒ consulta antes de reenviar, `Retry-After`, rejeição permanente, XSD), não a aceitação pela Sefin. Cenários específicos (ver `homologation.md`) continuam sem registro.
- A Calculadora foi validada contra a versão `1.8.0/V0078` em ambiente local, instalada do pacote oficial da Receita (`calculadora-1.8.0.tar.gz`, tag `1.8.0`, commit `949fb8883e9d2c67a1b7504fac020a9538aa2e2b`), não da imagem construída por `deploy/Dockerfile.rtc` (fixtures reais em `docs/fiscal/rtc/fixtures`). Não há registro de homologação na Sefin nem de produção com essa versão (ver `homologation.md`). O teste de contrato `rtc-integration` só roda com `RTC_CALCULATOR_URL`.

### 5.2 Calculadora RTC
- **Competência de 2027 (regime regular): calculada pela RTC `1.8.0/V0078`.** A 1.8.0 (publicada em 31/12/2026) traz as alíquotas nominais de 2027 desde 01/01/2027 (migração V0078, que antecipou a V0076; arts. 4º e 6º do Ato Conjunto RFB/CGIBS nº 29/2026): CBS 10,40%, IBS UF 0,05% e IBS Município 0,05%, sem `calculoSimulado` (fixture `ok-consultoria-2027`). A Corvo não envia alíquotas. A competência de 2026 não mudou (CBS 0,90%, IBS UF 0,10%, IBS Município 0,00%). Efeito da versão: com a RTC `1.7.2` ou anterior, competência a partir de 2027-01-01 no regime regular era recusada com `TAX_RATE_NOT_FOUND`; a 1.7.3/V0074 não foi adotada (aplicava alíquotas de 2027 desde 01/11/2026).
- **Competência ≥ 2028-01-01 (regime regular): bloqueada.** O motor exige alíquotas nominais que a base dele não tem; sem elas responde 422 (`aliquotas-nominais-nao-informadas`, fixture `error-2028-aliquotas-nominais`) e a Corvo devolve `TAX_RATE_NOT_FOUND` (não retryable). Com alíquotas informadas o motor calcula, mas marca `calculoSimulado: true`, que a Corvo rejeita. Nenhuma alíquota é estimada; `FISCAL_IBSCBS_UNAVAILABLE_MODE=warn` não contorna isso (só vale sem a Calculadora e até 31/12/2026). Isto vale até a Receita publicar uma versão com alíquotas de 2028.
- Diferimento (`gDif` com valor ≠ 0) em qualquer componente ⇒ `TAX_CALCULATION_UNSUPPORTED` (não mapeado).
- A ferramenta se declara **beta**; o grupo de endpoints de NFS-e também. O pacote oficial não traz arquivo de licença (decisão **E1**); o jar e o banco não são versionados no repositório.
- Partida do serviço ~4 min e ~714 MiB: o healthcheck usa `start_period: 420s`. Atualizações de versão são manuais (`runbooks/rtc-update.md`); o workflow semanal só avisa.
- A validação de NBS/CST/cClassTrib/cIndOp consulta o motor com a data da competência; com o motor fora do ar o erro é retryable (a invoice não é rejeitada na hora).

### 5.3 DPS (`DpsBuilder`)
- Só o layout `rtc-v1.01` está em produção (o `nt009-r1` fica restrito à Produção Restrita até o corte). Desde 01/12/2026 a Produção Restrita **rejeita** o `rtc-v1.01` (`E1235`): para emitir notas de teste na Sefin use `FISCAL_DPS_LAYOUT=auto` (a Produção Restrita usa `nt009-r1`; a produção troca em `FISCAL_NT009_CUTOVER_AT`, padrão `2027-01-01T00:00:00-03:00`). O padrão do código é `auto`: sem configurar nada, a produção troca para `nt009-r1` em `FISCAL_NT009_CUTOVER_AT`. Layout não registrado ⇒ `DPS_LAYOUT_UNSUPPORTED`. **A NT 009 release 1 (leiaute V1.04.01) só roda no layout `nt009-r1`; ver [`nt-009-prontidao.md`](./nt-009-prontidao.md). Releases 2 e 3 não são suportadas.**
- O grupo `IBSCBS` é apenas declaratório (`finNFSe`, `cIndOp`, `indDest`, CST e cClassTrib). `indFinal`, `tpOper`, `dest`, `imovel`, `gRefNFSe` e `tpEnteGov` **não** são preenchidos sem dado confirmado; se o XSD exigir algum deles em um cenário, a DPS falha por `DPS_SCHEMA_VALIDATION_FAILED` em vez de ser preenchida por suposição.
- `vTotTrib` (total aproximado de tributos) da NFS-e sai do `approximateTaxRates` do perfil de serviço (percentuais federal, estadual e municipal, ex.: IBPT); sem ele, vale o comportamento herdado (`pTotTribSN` no Simples, zerado no regime regular; na NF-e/NFC-e ele vem da tabela IBPT, seção 7); `regApTribSN` é `1` por padrão e vira `2` com `simplesApuracao: ISS_MUNICIPAL` no perfil fiscal (ISS pela alíquota do município, que precisa estar no `issRate` do perfil de serviço). A DPS com `2` nunca leva `pAliq`: funciona com convênio municipal ativo (E0635); município sem convênio ativo exige `pAliq` (E0640) e não é atendido. ISS retido pelo tomador com `2` é recusado (`TAX_CALCULATION_UNSUPPORTED`) até ser provado na Sefin. O `3` é recusado.
- A numeração DPS é reservada antes da montagem; quando o builder rejeita (layout/schema) o número fica consumido e associado à invoice, nunca devolvido à sequência.

### 5.4 Conciliação
- Tolerância de R$ 0,01 por tributo é uma política interna **pendente de confirmação fiscal (E3)**.
- Compara ISS (valor e base), CBS, IBS (UF, município e total) e a base de IBS/CBS; o valor líquido é apenas registrado.
- Divergência não altera a nota (status, XML e snapshot ficam intactos); o encaminhamento é humano (`runbooks/reconciliation-divergence.md`).

### 5.5 Fora do alcance deste plano (ver `docs/fiscal/mvp-mei-simples-pendencias.md`)
Regra de MEI/Simples a partir de 01/03/2027, checagem de adesão do município ao Emissor Nacional, roteiro de teste na Produção Restrita, validação com contador (totais aproximados, retenção de ISS, serviços permitidos ao MEI).

## 6. Cálculo pré-emissão (Plano 4)

- `POST /v1/invoices/calculate` está sempre disponível para API key/sessão
  autenticada com `nfse.invoices.issue`. Usa o mesmo rate limit HTTP autenticado
  dos outros endpoints (padrão 300/min por chave/sessão e 600/min por tenant), além de 120/min por tenant na rota.
- Aceita competência futura sem `options.type`, preservando o horizonte de
  `OUTBOX_SCHEDULE_MAX_DAYS` (30 dias por padrão). Não cria agendamento e resolve
  os perfis vigentes na competência. Não amplia o horizonte do `POST /invoices`.
- `ready` é cálculo pré-emissão; não valida certificado, prontidão de emissão ou
  aceite da Sefin. Os valores podem divergir na autorização. Não substitui
  homologação nem aconselhamento do responsável fiscal.
- Falhas fiscais esperadas retornam 200 `blocked` com dados parciais e
  `pendingFields`; falhas INTEGRATION retornam 503 com `Retry-After`, INTERNAL
  retorna 500 genérico. Request inválido e empresa inexistente mantêm 4xx normais.
- Nenhum dado é persistido pelo cálculo: não há invoice, evento, sequência DPS,
  outbox, snapshot/conciliação, crédito, webhook, BullMQ, S3 ou chamada à Sefin.
  Documento e nome do cliente não integram a resposta.
- **Desconto e paridade com a emissão:** o cálculo pré-emissão usa o desconto
  recebido no request. O mapper de persistência legado pode perder `discount`
  ao recarregar a nota para o worker; a paridade desta entrega foi verificada
  para entradas sem desconto. O problema precisa de correção separada antes
  de confiar em paridade de emissão com desconto. O fluxo de emissão não foi
  alterado nesta entrega.
- Simples que optar pelo regime regular em 2027, GOODS/MIXED e demais limitações acima continuam valendo.
- Perfis de serviço usam `service-tax-profiles`, nome real do contrato atual;
  o plano original citava `fiscal-services`. Não foi criada rota alternativa.

## 6-A. Datas novas da reforma (atualizado em 01/12/2026)

- **NT 009 em produção:** entrou em produção em **08/12/2026** (releases 1, 2 e 3, leiaute 1.02; não 07/12) e a release 4 (NT 009 v1.01, item 2.4: evoluções para o Simples Nacional) estava **em desenvolvimento** em 31/12/2026. Fonte oficial: <https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009>. O XSD de produção da NT 009 ainda não foi visto pela Corvo (o de produção restrita é o pacote 20261124). O layout antigo (NT 004 v2.0) segue aceito, sem data de fim.
- **Atos Conjuntos RFB/CGIBS nº 7/2026 e nº 27/2026** (oficiais): o [nº 27, de 22/12/2026](https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf), altera o nº 4/2026 e põe em 01/03/2027 o Simples sem a opção pelo regime regular (todos os documentos) e as alíneas "e" (bens imateriais), "f" (condomínio) e "g" (locações) do inciso III. As demais datas seguem o nº 7/2026.
- **NF-e/NFC-e, rejeição 1115** (grupo IBS/CBS ausente): suspensa, "implementação futura" e sem data (NT 2025.002 v1.51/v1.53). Fonte secundária, a confirmar.
- **[NT 2026.005 v1.01](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=) (NF-e/NFC-e), produção em 14/12/2026:** o MEI (CRT 4) não deve informar o grupo `IBSCBS` (item 2.3); os optantes do Simples (CRT 1 ou 2) devem informar `cAtivSN` em cada item (item 2.2). As regras de validação (seção 4) não trazem rejeição por falta de `cAtivSN`, e o evento de Tributação do Simples ficou para implementação futura. **Pendência:** a Corvo não gera `cAtivSN` na NF-e/NFC-e.
- **15/12/2026:** prazo do Senado para fixar a alíquota da CBS de 2027 (cumprido em 09/12/2026, ver `fiscal-dates.json`).
- **Calculadora RTC:** a 1.7.3/V0074 (PR #433) não foi adotada: aplicava alíquotas de 2027 desde 01/11/2026 (<https://github.com/ReceitaFederal/calculadora-rtc-regime-regular/issues/28>). Adotamos a 1.8.0/V0078 (issue #676), que aplica as alíquotas de 2027 só a partir de 01/01/2027 e não altera 2026. A 1.7.2/V0073 foi a versão fixada até 31/12/2026.
- **Acordo no STF, confirmado em norma:** o [Ato Conjunto RFB/CGIBS nº 30, de 30/12/2026](https://www.cgibs.gov.br/upload/arquivos/202612/31111003-ato-conjunto-rfb-cgibs-30-30-12-261231-110537.pdf), confirma o acordo homologado no STF que adia o início da **incidência e da cobrança** de IBS e CBS de 01/01/2027 para 01/03/2027. No código, `ibscbs.test-phase` vale até 28/02/2027 (competências de 01/01 a 28/02/2027 ficam em fase de teste, `collectionWaived: true`). Continuam iguais a tolerância do portal (`sefinToleranceUntil` 31/12/2026), o corte do leiaute 1.02 e a janela de revisão de 2027. **Em aberto:** a Calculadora RTC 1.8.0 já calcula o regime regular em 2027 (inclusive jan–fev/2027, com `collectionWaived: true` pela fase de teste), mas isso não foi homologado na Sefin; e `simples.ibscbs-effective` (opção do Simples pelo regime regular) segue em 01/01/2027, a revisar à luz do Ato 30. PIS/Cofins: o código não tem tratamento por data.
- **2027 em diante (fonte secundária, LC 214, a confirmar):** a partir de 01/03/2027 vale a CBS cheia e acabam PIS e COFINS; de 2029 a 2032 o ICMS e o ISS caem e o IBS sobe; em 2033 ICMS e ISS são extintos.

## 7. NF-e (modelo 55) e NFC-e (modelo 65)

Elas usam as mesmas rotas `/v1/invoices` (`type: "nfe"` ou `type: "nfce"`). Os roteiros estão em [`runbooks/nfe-homologacao.md`](runbooks/nfe-homologacao.md), [`runbooks/nfce-homologacao.md`](runbooks/nfce-homologacao.md) e [`runbooks/nfe-svc.md`](runbooks/nfe-svc.md).

| Tema | Situação |
| --- | --- |
| Ambiente | **Teste (homologação) e produção** para toda conta. Na Corvo gerenciada (corvo.tech) a produção está liberada (`NFE_PRODUCTION_ENABLED=true` na API, no worker e no site). Numa instalação própria o padrão é desligado, e a produção responde `422 NFE_PRODUCTION_DISABLED` até `NFE_PRODUCTION_ENABLED=true` (interruptor único, lido pela API, pelo worker e pelo site). Nenhuma nota emitida em teste tem valor fiscal. |
| Quem emite | Só empresas do Simples Nacional e MEI (CRT 1 ou 4), com CSOSN 102, 101, 400 ou 500. Outros regimes e outros CSOSN ficam fora. MEI emite só com CSOSN 102 ou 400 na NF-e e 102 na NFC-e: a SEFAZ recusa os outros (rejeição 782), e o Corvo barra antes do envio (`CSOSN_INVALID_FOR_MEI`). |
| Impostos | Quem emite informa CFOP, NCM e CSOSN de cada item, como o contador orientou. Não há cálculo de ICMS/PIS/COFINS próprios; o Corvo calcula o crédito do CSOSN 101 (`pCredSN`, da empresa ou do item) e o total aproximado de tributos `vTotTrib` pela tabela IBPT da UF do emitente (Lei 12.741/2012). Se a tabela não existe para a UF ou não tem o NCM, a nota segue **sem** `vTotTrib` e com aviso (`IBPT_TABLE_UNAVAILABLE` ou `IBPT_NCM_NOT_FOUND`); um `vTotTrib` informado pelo cliente prevalece. |
| Estados | NF-e: todos, pela SEFAZ do estado ou pela SVRS. NFC-e: endereços cadastrados para **todos os estados, menos AM e MA**, que respondem `422 UF_NOT_ENABLED` (a lista da ENCAT traz o QR Code deles sem `http`/`https`). GO, MG, MS, MT, PR, RS e SP têm autorizador próprio; os outros usam a SVRS, por não terem autorizador próprio nas listas. **Endereço cadastrado não prova nota autorizada**: os estados incluídos em 26/12/2026 não foram homologados por nós. A contingência off-line usa os mesmos endereços e também não foi validada por estado. [Goiás](runbooks/nfce-goias.md) e [Rio de Janeiro](runbooks/nfce-rio-janeiro.md) têm roteiro de aceite, que depende de A1/IE e validação do QR v3. |
| NFC-e | Sem CSC (usa o QR Code v3 online). A IE da empresa precisa estar credenciada na SEFAZ para emitir NFC-e. Não existe carta de correção. Contingência off-line existe (`tpEmis` 9; estado sem endereço de QR Code off-line responde `422 NFCE_OFFLINE_NOT_AVAILABLE`). O teste vai à SEFAZ de homologação (`NFE_TEST_PROVIDER=sefaz`, padrão) ou é simulado (`fake`). |
| Homologação | O spike contra a SEFAZ depende de um certificado A1 de uma empresa com Inscrição Estadual e deve ser rodado pelo dono do projeto: veja [`nfe-spike.md`](nfe-spike.md). Numa instalação própria, antes de ligar a produção, o roteiro de aceite dos runbooks precisa estar preenchido. |

## Calculadora do Simples Nacional: quando revisitar

A Receita publica uma calculadora própria do Simples Nacional (`calculadora-rtc-simples-nacional`, tag `1.0.2`).
Não integramos ainda: ela precisa da alíquota efetiva do Simples da empresa (`aliquotasEfetivas`, do PGDAS-D, ainda
indisponível), usa campos da NT 009 sem XSD publicado e vale a partir de 2027. Revisitar quando acontecer qualquer
um destes:

- saiu o endpoint assistido ou a release 16 do PGDAS-D;
- a NT 009 teve o XSD publicado;
- a data de obrigatoriedade para ME/EPP foi definida.

Veja [exemplos](examples.md), [observabilidade](observability.md) e o
[registro de homologação](homologation.md). A implementação e os testes de
cálculo não acrescentam homologação na Produção Restrita.

As datas fiscais que vêm aí estão em [`fiscal-dates.json`](fiscal-dates.json). O workflow `fiscal-dates` abre um issue 30 e 7 dias antes de cada uma (`scripts/check-fiscal-dates.sh`).
