# MVP para MEI e Simples Nacional — pendências e decisões em aberto

Data: 2026-10-15 · Status: **rascunho para discussão** (nenhuma decisão aqui está tomada) · Prazo-chave: **01/03/2027** (declaração do Simples)

Este documento reúne o que foi descoberto depois de planejarmos a FiscalEngine e que afeta a meta do MVP: **emitir NFS-e corretamente para MEI e Simples Nacional, de vários municípios**. Ele não é um plano de implementação. É a lista do que falta saber, decidir ou testar, para a gente voltar a ela com calma (ainda há tempo até 2027).

Convenção de confiança usada abaixo:

- **Verificado** — conferido por mim no código, numa chamada real ou num documento oficial lido.
- **Fonte secundária** — veio de blog, notícia ou resumo; precisa de confirmação oficial.
- **Não verificado** — hipótese ou lacuna.

---

## 1. Onde estamos

| Peça | Estado |
|---|---|
| Plano 1 — outbox na entrada + `SCHEDULE` (limite de 30 dias) | Implementado e mergeado |
| Plano 2 — núcleo da FiscalEngine (perfil fiscal, classificação, aplicabilidade, ISS, snapshot, handler na outbox) | Implementado e em uso (a flag `FISCAL_ENGINE_ENABLED` não existe mais no código) |
| Plano 3 — Calculadora RTC real, DpsBuilder, conciliação | Implementado (`limitations.md`, seção 5) |
| Plano 4 — preview (`POST /v1/invoices/calculate`), observabilidade, docs | Implementado (`limitations.md`, seção 6) |
| Teste de emissão real (Produção Restrita da Sefin) com MEI/Simples | O ambiente de teste emite e autoriza notas na Produção Restrita todos os dias; o roteiro por cenário (MEI/ME-EPP, tomador PF/PJ, municípios) segue sem registro em `homologation.md` |

Primeiros clientes previstos: o próprio dono do produto e empresas em **São Paulo** e **Uberlândia** (a confirmar, ver §4).

Para MEI e Simples em 2026 o plano 2 deixa a emissão seguir sem IBS/CBS (a ausência é tolerada até 31/12/2026; data oficial, orientação da CGNFS-e; depois dela o comitê não definiu a regra). O plano 3 não é necessário para esse caso. Para o Simples sem a opção pelo regime regular, a emissão com os campos de IBS/CBS passa a ser obrigatória em 01/03/2027 ([Ato Conjunto nº 27/2026](https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf)).

---

## 2. Marcos de data (fonte secundária, exceto onde indicado)

| Data                    | O que acontece                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01/09/2023              | NFS-e Nacional obrigatória para o MEI (tomador PJ, ou PF que solicite a nota)                                                                                                                                                                                                                                    |
| 01/10/2026              | Início do preenchimento de IBS/CBS na NFS-e pela regra geral (Ato Conjunto RFB/CGIBS nº 4/2026)                                                                                                                                                                                                                  |
| 01/11/2026              | Emissor Nacional obrigatório para ME/EPP do Simples (Resolução CGSN nº 191; houve adiamento de setembro)                                                                                                                                                                                                         |
| ~~01/12/2026~~          | ~~Categorias específicas do Ato Conjunto nº 4/2026~~ Substituída pelos Atos Conjuntos RFB/CGIBS nº 7/2026 e nº 27/2026: 01/03/2027 para bens imateriais, condomínio, locações, plataformas digitais e subitens 1.03, 1.05, 1.09 e 16.01; 01/01/2027 para os demais serviços (alínea "h") do regime regular |
| 08/12/2026 e 24/12/2026 | NT 009 em produção: releases 1 a 3 em 08/12 (já ocorreu). Release 4 (Simples) "em desenvolvimento" em 31/12/2026. O layout antigo segue aceito|
| 14/12/2026              | [NT 2026.005 v1.01](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=) da NF-e/NFC-e em produção: `cAtivSN` por item no Simples (CRT 1 ou 2); MEI (CRT 4) sem grupo `IBSCBS`. A Corvo ainda não gera `cAtivSN`|
| 15/12/2026              | Prazo do Senado para fixar a alíquota da CBS de 2027. **Fonte secundária, a confirmar**                                                                                                                                                                                                                          |
| 31/12/2026              | Fim da tolerância: até aqui a ausência dos campos de IBS/CBS não impede a autorização da nota. **Fonte oficial** (CGNFS-e). Depois dessa data o comitê não definiu a regra                                                                                                                                       |
| **01/01/2027**          | Ato Conjunto nº 7/2026: IBS/CBS na NFS-e do regime regular (alínea "h"; a "d" desde 01/10/2026). Incidência e cobrança de IBS/CBS passam para 01/03/2027 (Ato Conjunto nº 30/2026)|
| 01/03/2027              | Início da incidência e da cobrança de IBS/CBS (Ato Conjunto nº 30/2026). Obrigatoriedade para o Simples sem a opção pelo regime regular, para bens imateriais, condomínio e locações (Ato Conjunto nº 27/2026), e para plataformas digitais e subitens 1.03, 1.05, 1.09 e 16.01 (nº 7/2026)|

---

## 3. Pendências, em ordem de prioridade

### P1. Teste real na Produção Restrita da Sefin — **bloqueia o lançamento**

- **Problema:** a Sefin já autoriza as notas de teste da Corvo na Produção Restrita, mas não há roteiro registrado por cenário (MEI e Simples, tomador PF/PJ/sem tomador, municípios) que permita chamar algo de "homologado".
- **Falta:** certificado A1 de teste (ou de empresa real em homologação) e acesso à Produção Restrita.
- **Proposta:** roteiro com o CNPJ do dono como piloto: MEI e ME/EPP; tomador PF, PJ e sem tomador; pelo menos 2 ou 3 municípios; registrar o resultado em `docs/fiscal/homologation.md`.
- **Dependência:** é pessoa, não código. Sem isso nada pode ser chamado de "homologado".

### P2. Regra de MEI e Simples a partir de 01/03/2027 — **prazo duro**

- **Data ([Ato Conjunto RFB/CGIBS nº 27, de 22/12/2026](https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf), art. 1º, que altera o nº 4/2026):** "Para os contribuintes optantes pelo [...] Simples Nacional não optantes pelo regime regular da CBS e do IBS, a obrigatoriedade de emissão dos documentos iniciar-se-á em 1º de março de 2027." O [Ato Conjunto nº 30, de 30/12/2026](https://www.cgibs.gov.br/upload/arquivos/202612/31111003-ato-conjunto-rfb-cgibs-30-30-12-261231-110537.pdf), confirma o adiamento da incidência e da cobrança de IBS e CBS para a mesma data.
- **O que o leiaute pede (NT 009 v1.02 de 23/10/2026, item 2.4, <https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-009-se-cgnfse-v1-02.pdf>, e Anexo VI v1.04.02):** na DPS, `opSimpNac` ganha o valor 4 (optante pendente), `prest/regTrib/regApIBSCBSSN` (1 = IBS e CBS pelo SN, 2 = CBS pelo SN e IBS regular, 3 = ambos regulares) e `serv/cServ/cAtvSN` (7 a 14 e 90, bicondicional com `regApIBSCBSSN`; 16.01 exige 10; 7.02/7.05 exigem 12 ou 13). Ambos obrigatórios para ME/EPP e optante pendente e **proibidos para o MEI**. O destaque do Simples (`gTribSN`) e `vReceitaBrutaSN` são gerados pela Sefin **na NFS-e**; a DPS não leva valores. O grupo `IBSCBS` da DPS (CST, cClassTrib, cIndOp) segue declaratório.
- **Release 4 da NT 009:** o [cronograma oficial](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009), consultado em 31/12/2026, diz "Release 4 (em desenvolvimento) - NT009 v1.01, item 2.4: Evoluções para o Simples Nacional". A Corvo **não** envia os campos novos: não se inventa estrutura de XSD.
- **MEI:** a Resolução CGSN nº 140/2018, art. 106, § 1º, inciso V (Resolução CGSN nº 190/2026), dispensa o MEI de **destacar os valores** de IBS e CBS; o texto não trata expressamente de CST/cClassTrib. O FAQ da NFS-e (versão 1.5, item 15.4, <https://www.gov.br/nfse/pt-br/perguntas-frequentes>) **diverge** e cita o MEI como obrigado; a norma prevalece sobre o FAQ, que é explicativo. (Texto da resolução e do FAQ conforme a revisão do PR nº 514; não reconferidos no DOU.)
- **O que o código faz:** chave `FISCAL_SIMPLES_IBSCBS_DECLARATION` (`off` padrão; `simples`; `simples-mei`). Ligada, para competência a partir de 2027-03-01 (`simples.ibscbs-declaration`) a DPS do Simples ME/EPP (e do MEI, em `simples-mei`) leva o grupo `IBSCBS` com CST, cClassTrib e cIndOp, sem valores: `cbs`/`ibs` seguem `NOT_APPLICABLE`, a Calculadora RTC não é chamada e a conciliação não compara IBS/CBS. A classificação completa (NBS, CST, cClassTrib e cIndOp validados no catálogo) passa a ser exigida. Desligada, a DPS não muda. A opção pelo regime regular segue outra regra (`simples.ibscbs-effective`, 01/01/2027).
- **NF-e/NFC-e ([NT 2026.005 v1.01](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=), produção em 14/12/2026):** item 2.3, o MEI (CRT 4) não deve informar o grupo `IBSCBS`; item 2.2, os optantes do Simples (CRT 1 ou 2) devem informar, para cada item, o `cAtivSN`. A seção 4 não traz rejeição por falta de `cAtivSN`; o evento de Tributação do Simples ficou para implementação futura. A rejeição 1115 (grupo IBS/CBS ausente) está suspensa (fonte secundária).
- **Pendente:**
  - release 4 da NT 009: `regApIBSCBSSN` e `cAtvSN` (campo por empresa e por serviço, mais regra de `cAtvSN` por `cTribNac`), `opSimpNac=4` e leitura do `gTribSN` na NFS-e devolvida (o parser do `open-nfse` ainda exige `gIBS`/`gCBS`);
  - NF-e/NFC-e: `cAtivSN` por item;
  - `simples.ibscbs-effective` (opção pelo regime regular) frente ao adiamento da incidência para 01/03/2027;
  - validar com um contador e testar na Produção Restrita.
- **Quando ligar a chave:** depois que os campos da release 4 forem enviados (ou a Produção Restrita mostrar que a Sefin aceita ME/EPP sem eles), com os perfis de serviço completos e o aval do contador, a tempo de 01/03/2027. `simples-mei` segue desligado.
- **Histórico:** em 26/10/2026 decidiu-se emitir sem destaque; em 23/11 a decisão foi reaberta; em 11/12 a declaração entrou atrás de chave com data 01/01/2027; em 31/12 a data passou para 01/03/2027 (Ato 27).

### P3. Adesão do município ao Emissor Nacional

- **Problema:** a Corvo consulta a adesão do município (`MunicipalityAgreementService`, via `consultarConvenio` do `open-nfse`) e guarda a resposta na empresa, mas só informa: o resultado nunca bloqueia a emissão (ver `municipality-agreement.service.ts`). Em cidade fora do padrão, o cliente ainda pode receber erro da Sefin.
- **Números (fonte secundária, com datas diferentes — não comparáveis entre si):**

| Medida                                     | Número                                      | Data     |
| ------------------------------------------ | ------------------------------------------- | -------- |
| Municípios que formalizaram o convênio     | 5.465 (cerca de 98% de ~5.570, conta minha) | jan/2026 |
| Desses, com a plataforma em operação ativa | 1.898 (34,7%)                               | jan/2026 |
| Municípios no Emissor Nacional             | mais de 2.000                               | mai/2026 |
| Ainda fora do padrão                       | 501                                         | dez/2025 |

Cobertura da população entre os aderentes: cerca de 97%; todas as capitais assinaram o convênio. "Assinar o convênio" não significa desligar o sistema municipal.

- **Cidades de interesse (fonte secundária, a confirmar):**

| Cidade             | Situação encontrada                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| São Paulo          | Manteve o emissor próprio (Nota Paulistana) com layout nacional; quem está obrigado ao Emissor Nacional passa a emitir nele |
| Uberlândia         | Anunciou o Emissor Nacional a partir de 01/01/2026; cronograma oficial não encontrado                                       |
| Rio de Janeiro     | Padrão nacional para todos os contribuintes de ISS a partir de 01/01/2026                                                   |
| Belo Horizonte     | Emissores nacionais desde out/2025                                                                                          |
| Curitiba           | Migração em etapas: out/2025, nov/2025 (Simples), jan/2026 (demais)                                                         |
| Porto Alegre       | Emissão exclusiva no nacional desde 01/11/2025                                                                              |
| Salvador, Brasília | Sem informação encontrada                                                                                                   |

- **Pergunta em aberto:** como a obrigação do Simples (01/11/2026) se aplica em cidades que mantêm sistema próprio, como São Paulo.
- **Proposta:** consultar o convênio do município antes de emitir (com cache) e devolver erro claro. Se a consulta exigir certificado, usar o do dono do produto para validar.

### P4. `regApTribSN` fixo em `1`

- **Verificado:** `NfseWorkflowService.payload()` envia sempre `regApTribSN: 1` (tributos federais e municipais pelo Simples). Para ME/EPP que ultrapassaram o sublimite o valor correto pode ser outro.
- **Proposta:** guardar o regime de apuração no perfil fiscal (campo que eu tinha cortado do modelo como "especulativo") e usar na DPS. Padrão continua `1`.

### P5. Pontos a validar com um contador

- **Totais aproximados de tributos:** resolvido — a empresa do Simples informa a alíquota efetiva (`simplesRate`) no cadastro e a Corvo envia `pTotTribSN` em toda nota; o MEI não informa nada. Para atualizar a alíquota, edite a empresa (`PATCH /v1/companies/:id`).
- **Retenção de ISS pelo tomador (Simples):** resolvido — `simplesIssRate` na empresa (opcional, só Simples) carrega a alíquota efetiva de ISS da faixa (LC 123/2006, art. 21, §4º, I) e o `DpsBuilder` preenche `pAliq` quando `tpRetISSQN` indica retenção; sem a alíquota informada a emissão com retenção é bloqueada (`MISSING_CONFIGURATION`).
- **Serviços permitidos ao MEI:** a Sefin rejeita atividades que o MEI não pode prestar; a Corvo hoje só repassa a mensagem.
- **MEI sem tomador:** quando a nota é obrigatória (tomador PJ, ou PF que solicite) e como a Corvo deve tratar o caso sem tomador.

### P6. Municípios com sistema próprio — decisão de produto

- **Contexto:** a Corvo fala só com o sistema nacional. Intermediários como a NFE.io têm integrações separadas com cada prefeitura que mantém protocolo próprio (não consegui confirmar o detalhe da cobertura deles).
- **Open source (fonte secundária):** o ACBr (biblioteca `ACBrLib`) trata o padrão nacional como mais um provedor e cobre muitos sistemas municipais. Um relato antigo fala em ~59% das cidades (3.303 de 5.571); pode estar desatualizado. Não encontrei open source que garanta emissão correta em todas as cidades.
- **Opções:** (a) MVP só no nacional e erro claro fora dele; (b) integrar ACBr para as cidades fora do padrão; (c) parceria com um intermediário.
- **Recomendação provisória:** (a), medindo de onde vêm os clientes antes de decidir (b) ou (c).

### P7. Calculadora RTC — o que ficou decidido e o que não

- **Verificado em 2026-10-15** (app `1.6.0`, dados `V0059`; detalhes em `docs/fiscal/rtc/`): programa oficial distribuído como zip com jar Java 21 e banco SQLite; roda offline na porta 8080; partida ~4 min; ~714 MiB; 25–440 ms por cálculo; Simples é um campo do pedido, não outro componente.
- **Competências de 2027 em diante:** o motor exige alíquotas nominais que a base dele ainda não tem. Sem elas ⇒ erro 422; com alíquotas informadas ⇒ calcula, mas marca `calculoSimulado: true`. A Corvo não pode estimar alíquotas, então 2027+ fica bloqueado para **cálculo de valores** até o governo publicar as alíquotas. Isso é separado de P2 (declarar o grupo não exige calcular).
- **Uso:** para o MVP de MEI/Simples a Calculadora serve sobretudo para **validar/descobrir a classificação** (CST, cClassTrib, cIndOp). O cálculo de valores só funciona de verdade em 2026.
- **Em aberto:** licença de uso em produção (o pacote não traz arquivo de licença; o governo descreve a ferramenta como gratuita e de código aberto), quem opera a atualização de versão, e se vale hospedar a Calculadora já no MVP.

### P8. Decisões pendentes herdadas do plano 2 (`docs/fiscal/limitations.md`)

- **D1:** modo `block` ou `warn` para IBS/CBS obrigatório enquanto o adaptador real não existir. Não afeta MEI/Simples em 2026.
- **D2:** quem pode aprovar um perfil fiscal em `live`.
- **D3:** lista das categorias específicas do Ato Conjunto nº 4/2026, alterado pelo nº 7/2026 (subitens da LC 116).

---

## 4. Perguntas para responder antes de planejar

1. A empresa do dono do produto é **MEI ou Simples**? Em qual **cidade**?
2. Quais cidades terão os primeiros clientes além de São Paulo e Uberlândia?
3. Há **certificado A1 de teste** e acesso à Produção Restrita?
4. Quem será o **contador/consultor** que confirma P2 e P5?
5. O MVP aceita **só o sistema nacional** (P6, opção a)?

---

## 5. Sugestão de ordem (sem compromisso)

1. Responder a §4 e obter o certificado (P1).
2. Ler o texto oficial e confirmar P2 e P5 com um contador.
3. Escrever um "Plano 2B" curto: regra de 2027 baseada no perfil, `regApTribSN`, consulta de município, roteiro de teste.
4. Implementar o plano 3 já com o gancho de declaração do grupo IBSCBS para MEI/Simples; cálculo de valores e conciliação ficam para depois.
5. Rodar o roteiro de homologação (P1) antes de qualquer cliente real.

---

## 6. Fontes

Oficiais:

- [Ato Conjunto RFB/CGIBS nº 27/2026](https://www.cgibs.gov.br/upload/arquivos/202612/23212123-ato-conjunto-rfb-cgibs-27pdf-261223-212048.pdf)
- [Ato Conjunto RFB/CGIBS nº 30/2026](https://www.cgibs.gov.br/upload/arquivos/202612/31111003-ato-conjunto-rfb-cgibs-30-30-12-261231-110537.pdf)
- [NT 2026.005 v1.01 da NF-e](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=)
- [Cronograma das releases da NT 009](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009)

Fonte secundária, a confirmar nos documentos oficiais:

- [Fenacon / CRC-MS — NFS-e Nacional obrigatória para ME e EPP em 01/11/2026](https://crcms.org.br/?p=37798)
- [Portal da Reforma Tributária — 5.465 municípios aderentes](https://www.reformatributaria.com/tecnologia/lista-de-municipios-aderentes-a-nfs-e-nacional-chega-a-5-465-so-347-estao-com-a-plataforma-em-operacao-ativa/)
- [Projeto ACBr — panorama da adesão](https://www.projetoacbr.com.br/forum/topic/92571-panorama-da-ades%C3%A3o-ao-padr%C3%A3o-nacional)
- [AMDJUS — São Paulo e Brasília fora do padrão](https://amdjus.com.br/exclusao-de-sao-paulo-e-brasilia-da-nfs-e-nacional-surpreende-contribuintes/)
- [Trivium Contábil — NFS-e em São Paulo 2026](https://triviumcontabil.com.br/?p=17450)
- [Nota Gateway — Uberlândia](https://notagateway.com.br/?p=8028)
- [NFE.io — desafio de emitir em diferentes prefeituras](https://nfe.io/blog/integracao/api-de-nfs-e-o-desafio-de-emitir-notas-em-diferentes-prefeituras-e-como-resolver/)
- [TabNews — cobertura do ACBr (relato antigo)](https://www.tabnews.com.br/valterpatrick/emissao-de-nfse-para-59-por-cento-das-cidades-brasileiras)

Verificado diretamente: `docs/fiscal/rtc/` (contrato, OpenAPI e fixtures da Calculadora), `docs/fiscal/limitations.md`, `docs/fiscal/rules-verification.md`, README e tipos do `open-nfse` 0.11.0, e o código de `NfseWorkflowService`.
