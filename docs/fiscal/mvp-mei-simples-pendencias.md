# MVP para MEI e Simples Nacional — pendências e decisões em aberto

Data: 2026-10-15 · Status: **rascunho para discussão** (nenhuma decisão aqui está tomada) · Prazo-chave: **01/01/2027**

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

Para MEI e Simples em 2026 o plano 2 deixa a emissão seguir sem IBS/CBS (a ausência é tolerada até 31/12/2026; data oficial, orientação da CGNFS-e; depois dela o comitê não definiu a regra). O plano 3 não é necessário para esse caso.

---

## 2. Marcos de data (fonte secundária, exceto onde indicado)

| Data                    | O que acontece                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01/09/2023              | NFS-e Nacional obrigatória para o MEI (tomador PJ, ou PF que solicite a nota)                                                                                                                                                                                                                                    |
| 01/10/2026              | Início do preenchimento de IBS/CBS na NFS-e pela regra geral (Ato Conjunto RFB/CGIBS nº 4/2026)                                                                                                                                                                                                                  |
| 01/11/2026              | Emissor Nacional obrigatório para ME/EPP do Simples (Resolução CGSN nº 191; houve adiamento de setembro)                                                                                                                                                                                                         |
| ~~01/12/2026~~          | ~~Categorias específicas do Ato Conjunto nº 4/2026~~ Substituída pelo Ato Conjunto RFB/CGIBS nº 7/2026 (11/11/2026, DOU 13/11): 01/01/2027 para bens imateriais, condomínio, locações e demais serviços (alíneas "d" a "h" no Simples); 01/03/2027 para plataformas digitais e subitens 1.03, 1.05, 1.09 e 16.01 |
| 08/12/2026 e 24/12/2026 | NT 009 em produção: releases 1 a 3 em 08/12 (já ocorreu) e release 4 (Simples) prevista para 24/12. O layout antigo segue aceito                                                                                                                                                                                 |
| 14/12/2026              | NT 2026.005 da NF-e/NFC-e do Simples (`tpRegimeIBSCBS`, `cAtivSN`, `gTribSN`) em produção, adiada de 16/11. **Fonte secundária, a confirmar.** A Corvo ainda não gera esses campos                                                                                                                               |
| 15/12/2026              | Prazo do Senado para fixar a alíquota da CBS de 2027. **Fonte secundária, a confirmar**                                                                                                                                                                                                                          |
| 31/12/2026              | Fim da tolerância: até aqui a ausência dos campos de IBS/CBS não impede a autorização da nota. **Fonte oficial** (CGNFS-e). Depois dessa data o comitê não definiu a regra                                                                                                                                       |
| **01/01/2027**          | Ato Conjunto nº 7/2026: IBS/CBS na NFS-e do regime regular e nas alíneas "d" a "h" do Simples. O MEI é dispensado (Resolução CGSN nº 140/2018, art. 106, § 1º, V). Fonte secundária, a confirmar: CBS cheia e fim de PIS/COFINS                                                                                                            |
| 01/03/2027              | Ato Conjunto nº 7/2026: demais hipóteses do Simples e categorias específicas. Fonte secundária, a confirmar no texto do Ato 7: NF-e/NFC-e do Simples (venda a consumidor final) no novo padrão                                                                                                                   |

---

## 3. Pendências, em ordem de prioridade

### P1. Teste real na Produção Restrita da Sefin — **bloqueia o lançamento**

- **Problema:** a Sefin já autoriza as notas de teste da Corvo na Produção Restrita, mas não há roteiro registrado por cenário (MEI e Simples, tomador PF/PJ/sem tomador, municípios) que permita chamar algo de "homologado".
- **Falta:** certificado A1 de teste (ou de empresa real em homologação) e acesso à Produção Restrita.
- **Proposta:** roteiro com o CNPJ do dono como piloto: MEI e ME/EPP; tomador PF, PJ e sem tomador; pelo menos 2 ou 3 municípios; registrar o resultado em `docs/fiscal/homologation.md`.
- **Dependência:** é pessoa, não código. Sem isso nada pode ser chamado de "homologado".

### P2. Regra de MEI e Simples a partir de 01/01/2027 — **prazo duro**

- **Atualização (2026-10-26): resolvido.** MEI e Simples que não optaram pelo regime regular emitem em 2027 sem destacar IBS/CBS (`NOT_APPLICABLE`). Quem optar pelo regime regular continua bloqueado. O texto abaixo é o registro da discussão original.
- **Atualização (2026-11-23): decisão REABERTA, sem mudança de código.** Motivos: (1) o leiaute da NT 009 tem campos próprios para o Simples (`regApIBSCBSSN`, `gTribSN`); (2) nenhum texto oficial lido isenta o Simples ou o MEI de informar IBS/CBS, e o Ato Conjunto nº 7/2026 mantém a obrigação de emissão do Simples em 01/01/2027 (alíneas "d" a "h") e 01/03/2027 (demais casos); (3) para o MEI não há nenhuma fonte oficial lida. O código segue como está (sem destaque) até haver decisão com um contador ou resposta da CGNFS-e. Pendente. (Os motivos (2) e (3) estão superados para o MEI: há norma que o dispensa, ver abaixo.)
- **Atualização (2026-12-11): leitura das fontes oficiais; implementado atrás de chave, padrão desligado.**
  - **O que o Ato exige:** o Ato Conjunto RFB/CGIBS nº 7/2026 (11/11/2026, <https://www.cgibs.gov.br/upload/arquivos/202611/13061456-ato-conjunto-7-rfb-cgibs-alteracao-ato-4.pdf>), art. 1º, § 1º, fixa para os "optantes pelo Simples Nacional" a obrigatoriedade de **emitir o documento** (com IBS/CBS) em 01/01/2027 nas alíneas "d" a "h" do inciso III e em 01/03/2027 nas demais. No texto do Ato 4/2026 (<https://www.cgibs.gov.br/upload/arquivos/202607/31091735-20260730-16h30-ato-conjunto-rfb-cgibs-na-c2-ba-4-260731-090909.pdf>), a alínea "d" é todo serviço da lista da LC 116 fora de plataformas digitais e dos subitens 1.03, 1.05, 1.09 e 16.01 (estes e as plataformas são as alíneas "a" a "c", de 01/03/2027); "e" bens imateriais, "f" condomínio, "g" locações e "h" demais fornecimentos. Ou seja, quase todo serviço do Simples cai em "d" a "h". O Ato não diz nada sobre valores, alíquotas nem MEI.
  - **O que o leiaute pede (NT 009 v1.02 de 23/10/2026, item 2.4, <https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-009-se-cgnfse-v1-02.pdf>, e Anexo VI v1.04.02):** na DPS, `opSimpNac` ganha o valor 4 (optante pendente), `prest/regTrib/regApIBSCBSSN` (1 = IBS e CBS pelo SN, 2 = CBS pelo SN e IBS regular, 3 = ambos regulares) e `serv/cServ/cAtvSN` (7 a 14 e 90, bicondicional com `regApIBSCBSSN`; 16.01 exige 10; 7.02/7.05 exigem 12 ou 13). Ambos obrigatórios para ME/EPP e optante pendente e **proibidos para o MEI**. O destaque do Simples (`gTribSN` com `pIBSSN`, `vIBSSN`, `pCBSSN`, `vCBSSN`) e `vReceitaBrutaSN` são gerados pela Sefin **na NFS-e**; a DPS não leva valores, e as alíquotas vêm da Calculadora oficial. O grupo `IBSCBS` da DPS (CST, cClassTrib, cIndOp) segue declaratório.
  - **Os campos novos ainda não estão em XSD publicado.** O XSD v1.02 de 08/12/2026 e o Anexo I v1.02 de 10/12/2026 não têm `regApIBSCBSSN`, `cAtvSN`, `gTribSN` nem `opSimpNac=4`. O cronograma (<https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009>) lista a release 4 como "em desenvolvimento", prevista para 24/12/2026. Por isso a Corvo **não** envia esses campos: não se inventa estrutura de XSD. Quando a release 4 sair, a DPS de ME/EPP sem `regApIBSCBSSN`/`cAtvSN` deve ser recusada pela Sefin.
  - **MEI:** dispensado. A Resolução CGSN nº 140/2018, art. 106, § 1º, inciso V (Resolução CGSN nº 190/2026), dispensa o MEI de **destacar os valores** de IBS e CBS nos documentos fiscais das vendas e prestações; o texto não trata expressamente do preenchimento de CST/cClassTrib. O FAQ da NFS-e (versão 1.5, de 23/11/2026, item 15.4, <https://www.gov.br/nfse/pt-br/perguntas-frequentes>) **diverge**: cita o MEI como obrigado a preencher IBS/CBS a partir de 01/01/2027. A norma prevalece sobre o FAQ, que é explicativo. (Texto da resolução e do FAQ conforme a revisão do PR nº 514; não reconferidos no DOU nem no gov.br.) A NT 009 diz ainda que ele não informa `regApIBSCBSSN` nem `cAtvSN`, e que a NFS-e dele não leva `gTribSN`. O modo `simples-mei` continua separado e desligado.
  - **O que foi feito:** chave `FISCAL_SIMPLES_IBSCBS_DECLARATION` (`off` padrão; `simples`; `simples-mei`). Ligada, para competência a partir de 2027-01-01 (`simples.ibscbs-effective`) a DPS do Simples ME/EPP (e do MEI, em `simples-mei`) leva o grupo `IBSCBS` com CST, cClassTrib e cIndOp, sem valores: `cbs`/`ibs` seguem `NOT_APPLICABLE`, a Calculadora RTC não é chamada e a conciliação não compara IBS/CBS. A classificação completa (NBS, CST, cClassTrib e cIndOp validados no catálogo) passa a ser exigida, como no regime regular. Por segurança, a regra não separa 01/01 de 01/03/2027: declarar antes da obrigatoriedade é permitido (E0850 só veda antes de 01/01/2026).
  - **Por que desligada:** (1) falta a release 4; (2) quem emite hoje precisa ter o perfil de serviço com NBS/CST/cClassTrib/cIndOp; (3) o MEI é dispensado (ver acima), então `simples-mei` é só para quem decidir declarar mesmo assim. Antes de ligar, conferir com um contador e testar na Produção Restrita.
  - **Pendente:** `regApIBSCBSSN` e `cAtvSN` (campo por empresa e por serviço, mais regra de `cAtvSN` por `cTribNac`), `opSimpNac=4`, leitura do `gTribSN` na NFS-e devolvida (o parser do `open-nfse` ainda exige `gIBS`/`gCBS`) e a data de 01/03/2027 por subitem (1.03, 1.05, 1.09, 16.01 e plataformas).
- **Atualização (2026-12-31): calendário a confirmar; nenhuma data mudou no código.** Fontes **secundárias** dizem que o Ato Conjunto RFB/CGIBS nº 27, de 22/12/2026, passou a obrigatoriedade do Simples sem a opção pelo regime regular para 01/03/2027, com dispensa do destaque até 28/02/2027 ([Rogeri Contabilidade, Ato 27](https://rogericontabilidade.com.br/2026/12/25/ato-conjunto-rfb-cgibs-27-2026-simples-aluguel-condominio-marco-2027/), [Atos 28 e 29](https://rogericontabilidade.com.br/2026/12/30/atos-conjuntos-rfb-cgibs-28-29-2026-aliquotas-cbs-ibs-2027/), [E-Simples Auditoria](https://www.esimplesauditoria.com/ato-conjunto-27-simples-nacional)). Os textos oficiais não foram lidos (cgibs.gov.br, gov.br e in.gov.br inacessíveis no ambiente da consulta). Confirmar no DOU antes de ligar a chave ou de mudar `simples.ibscbs-effective`, que também vale para a opção pelo regime regular. Na mesma data, a publicação de um XSD com os campos da release 4 da NT 009 também não pôde ser conferida no portal nacional, e a busca não achou confirmação dela.
- **Situação do código com a chave desligada (padrão):** as estratégias de MEI e Simples (sem opção pelo regime regular) devolvem IBS/CBS como `NOT_APPLICABLE` também em 2027, sem destaque, e a emissão **não** é bloqueada (ver `mei-tax.strategy.ts` e `simples-nacional-tax.strategy.ts`). Quem optar pelo regime regular segue a regra do regime regular. Se a decisão reaberta em 23/11 mandar destacar, essa regra precisa mudar.
- **O que se sabe (fonte secundária):**
  - o Ato Conjunto RFB/CGIBS nº 4/2026 (30/07/2026) fixa 01/01/2027 para optantes do Simples preencherem os campos de IBS/CBS;
  - quem fez a opção pelo destaque antecipado em setembro/2026 também entra nessa data;
  - depois do início da obrigação, a falta dos campos gera desconformidade sujeita a sanção;
  - para o MEI, um blog afirma a obrigação em 2027, mas a Resolução CGSN nº 140/2018, art. 106, § 1º, inciso V (Resolução CGSN nº 190/2026), dispensa o MEI.
- **NF-e/NFC-e (fonte secundária, a confirmar):** o MEI (CRT 4) não informa o grupo IBSCBS na NF-e (aviso da Calculadora RTC 1.7.3). A revisão do PR nº 514 aponta a NT 2026.005 v1.01 (02/12/2026) como fonte oficial (<https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?conteudo=zSgnErINMF8=>); o documento não pôde ser aberto em 31/12/2026, então o texto segue não confirmado. A rejeição 1115 (grupo IBS/CBS ausente) está suspensa, sem data. A NT 2026.005 pede `tpRegimeIBSCBS`, `cAtivSN` e `gTribSN` para o Simples e a Corvo ainda não gera esses campos.
- **O que falta saber:**
  - a **lista exata de campos** que MEI e Simples preenchem;
  - o texto da **opção** do Simples pelo regime regular de IBS/CBS (Resolução CGSN) e o prazo dessa opção;
  - se a Sefin calcula e consolida os valores (a DPS só declara a classificação), como no restante do leiaute.
- **Indícios técnicos (verificado):** o grupo `IBSCBS` da DPS no `open-nfse` é declaratório (`finNFSe`, `cIndOp`, `indDest`, `gIBSCBS` com CST e cClassTrib). Para barbearia (NBS `126021000`) a Calculadora devolveu CST `000` e cClassTrib `000001`, (data da consulta não registrada). Isso **não** foi validado para o Simples em 2027.
- **Proposta:** (1) ler o texto oficial do Ato Conjunto e da resolução da CGSN; (2) confirmar com um contador; (3) trocar o bloqueio por uma regra baseada no perfil (a empresa declara se está obrigada ao destaque; se sim, a engine monta o grupo; se não, a nota segue sem ele).
- **Consequência para o plano 3:** a parte "declarar o grupo IBSCBS na DPS + validar a classificação" deixa de ser opcional para o MVP. A parte de **calcular valores** e a **conciliação** continuam opcionais.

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

Fonte secundária, a confirmar nos documentos oficiais:

- [Fenacon / CRC-MS — NFS-e Nacional obrigatória para ME e EPP em 01/11/2026](https://crcms.org.br/?p=37798)
- [Contábeis — novas datas de IBS/CBS nas notas](https://www.contabeis.com.br/artigos/78468/novas-datas-ibs-e-cbs-nas-notas-fiscais-entenda-o-cronograma/)
- [Machado Meyer — cronograma oficial de IBS/CBS (Ato Conjunto 4/2026)](https://www.machadomeyer.com.br/pt/inteligencia-juridica/publicacoes-ij/tributario-ij/rfb-e-cgibs-definem-cronograma-oficial-de-obrigatoriedade-dos-documentos-fiscais-eletronicos-com-ibs-e-cbs)
- [Sigcorp — Ato Conjunto nº 4/2026](https://sigcorp.com.br/atencao-rfb-cgibs-publicaram-novo-cronograma-oficial-do-ibs-cbs-para-os-documentos-fiscais-eletronicos-ato-conjunto-no-4-2026/)
- [Meu Contador Online — MEI e IBS/CBS em 2027 (fonte única para o MEI)](https://www.meucontadoronline.com.br/blog/mei-sera-obrigado-a-preencher-ibs-cbs/)
- [Portal da Reforma Tributária — 5.465 municípios aderentes](https://www.reformatributaria.com/tecnologia/lista-de-municipios-aderentes-a-nfs-e-nacional-chega-a-5-465-so-347-estao-com-a-plataforma-em-operacao-ativa/)
- [Projeto ACBr — panorama da adesão](https://www.projetoacbr.com.br/forum/topic/92571-panorama-da-ades%C3%A3o-ao-padr%C3%A3o-nacional)
- [AMDJUS — São Paulo e Brasília fora do padrão](https://amdjus.com.br/exclusao-de-sao-paulo-e-brasilia-da-nfs-e-nacional-surpreende-contribuintes/)
- [Trivium Contábil — NFS-e em São Paulo 2026](https://triviumcontabil.com.br/?p=17450)
- [Nota Gateway — Uberlândia](https://notagateway.com.br/?p=8028)
- [NFE.io — desafio de emitir em diferentes prefeituras](https://nfe.io/blog/integracao/api-de-nfs-e-o-desafio-de-emitir-notas-em-diferentes-prefeituras-e-como-resolver/)
- [TabNews — cobertura do ACBr (relato antigo)](https://www.tabnews.com.br/valterpatrick/emissao-de-nfse-para-59-por-cento-das-cidades-brasileiras)

Verificado diretamente: `docs/fiscal/rtc/` (contrato, OpenAPI e fixtures da Calculadora), `docs/fiscal/limitations.md`, `docs/fiscal/rules-verification.md`, README e tipos do `open-nfse` 0.11.0, e o código de `NfseWorkflowService`.
