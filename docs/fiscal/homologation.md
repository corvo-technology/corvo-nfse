# Homologação — Calculadora RTC (IBS/CBS)

Registro das versões da Calculadora RTC (Calculadora de Tributos do IBS/CBS,
`deploy/Dockerfile.rtc`) homologadas contra o contrato da Corvo
(`docs/fiscal/rtc/README.md` + fixtures).

## Versões homologadas

| Data | Versão (app/db) | Ambiente | Como verificado | Resultado |
| --- | --- | --- | --- | --- |
| 2026-12-31 | `1.8.0/V0078` (tag `1.8.0`, commit `949fb8883e9d2c67a1b7504fac020a9538aa2e2b`, dados de 2026-12-31) | local (`http://127.0.0.1:8080/api`), instância do pacote oficial da Receita `calculadora-1.8.0.tar.gz`, **não** a imagem construída por `deploy/Dockerfile.rtc` (o Dockerfile foi apenas atualizado para a 1.8.0 e não foi construído nesta verificação) | `RTC_CALCULATOR_URL=http://127.0.0.1:8080/api yarn jest rtc-integration --runInBand`; `RTC_URL=http://127.0.0.1:8080/api sh api/scripts/rtc-smoke.sh`; fixtures recapturados com `scripts/rtc-capture-fixtures.mjs` | PASS (rtc-integration 6/6; smoke vCBS 9.00 / vIBS 1.00). 2026 inalterado (CBS 0,90%, IBS UF 0,10%, IBS Município 0,00%). 2027 passa a calcular sem `calculoSimulado` (CBS 10,40%, IBS UF 0,05%, IBS Município 0,05%; base 1000 ⇒ CBS 104,00, IBS 1,00; fixture `ok-consultoria-2027`). 2028 segue 422 `aliquotas-nominais-nao-informadas` ⇒ `TAX_RATE_NOT_FOUND` (fixture `error-2028-aliquotas-nominais`). Verificação só do contrato local: **sem homologação na Sefin e sem validação em produção.** |
| 2026-11-23 | `1.7.2/V0073` (tag `1.7.2`; a Receita moveu a tag em 25/11/2026 e hoje o commit fixado em `deploy/Dockerfile.rtc` é `39363aa`) | CI do PR #221 (imagem construída do repositório oficial no GitHub) | `RTC_URL=<instância> sh api/scripts/rtc-smoke.sh`; `RTC_CALCULATOR_URL=<instância> yarn jest rtc-integration`; fixtures recapturados com `scripts/rtc-capture-fixtures.mjs` | PASS (smoke vCBS 9.00 / vIBS 1.00 + 4/4). Valores dos fixtures iguais aos da 1.6.2/V0066; só mudou a `memoriaCalculo` (agora em `gIBSCBS.memoriaCalculo`). |
| 2026-11-02 | publicada: `1.6.2-a39944eb/V0066`; offline: `1.6.2/V0066` | local (`http://127.0.0.1:18080/api`) | ZIP oficial com SHA-256 `2f5e797698db0428f4b11bf30212265023cf8995e73a08ff1f680b101862b01c`; `RTC_URL=http://127.0.0.1:18080/api sh api/scripts/rtc-smoke.sh`; `RTC_CALCULATOR_URL=http://127.0.0.1:18080/api yarn jest rtc-integration` | PASS (smoke + 4/4 depois de atualizar a versão nos fixtures). Valores de tributos idênticos aos de `1.6.0/V0059`; mudou só a base (exclui classificação indevida de `CLASSIF_NBS_INDOP_LC`). |
| 2026-10-22 | publicada: `1.6.0-0ea3a901/V0059`; offline: `1.6.0/V0059` | local (`http://localhost:18081/api`) | ZIP oficial com SHA-256 `7af792547d054d8613f4bbba6cfab0d51d12d674bb30ff94a9f6432f0da38c21`; `RTC_URL=http://localhost:18081/api sh api/scripts/rtc-smoke.sh`; `RTC_CALCULATOR_URL=http://localhost:18081/api yarn jest rtc-integration` | PASS (smoke + 4/4). A revisão publicada não é exposta pelo runtime offline do ZIP. |
| 2026-10-14 | `1.6.0/V0059` | local (`http://localhost:18080/api`) | `RTC_CALCULATOR_URL=http://localhost:18080/api yarn jest rtc-integration` — replay dos fixtures reais `ok-versao`, `ok-base-calculo-nfse-2026`, `ok-consultoria-2026`, `ok-reducao-60-2026` | PASS (4/4) |

O teste de contrato (`src/modules/invoice/infra/fiscal/rtc/rtc-contract.rtc-integration.spec.ts`)
fica `skip` sem `RTC_CALCULATOR_URL`; execute-o sempre que a Calculadora for
atualizada para confirmar que request/response continuam compatíveis antes de
subir a versão nova.

## Emissão com DPS pronta (cliente do SDK, transporte simulado)

| Data | Alvo | Como verificado | Resultado |
| --- | --- | --- | --- |
| 2026-10-15 | `OpenNfseProvider` com `preparedDps` (open-nfse `0.11.0`) | `yarn jest --config ./test/jest-fiscal.json test/fiscal-dps-emission` — SDK nativo, `MockAgent` no lugar da Sefin, `NfseClientFake`, Postgres local | PASS (9/9): assina em `dryRun` sem transmitir; timeout deixa resultado indeterminado e o `issue` seguinte consulta o status antes de reenviar (mesmo `infDPS.Id`, mesma assinatura); `Retry-After` do 429 é respeitado; rejeição permanente devolve a mensagem da Sefin; DPS inválida no XSD falha antes de transmitir; conciliação do XML autorizado contra o snapshot |

**Este teste automatizado NÃO é homologação na Sefin.** O transporte é simulado. As notas de teste da API (`corvo_test_`, `NFSE_TEST_PROVIDER=sefin`) são emitidas de verdade na Produção Restrita, mas sem roteiro registrado aqui.

## Produção Restrita da Sefin

O ambiente de teste emite e autoriza notas na Produção Restrita diariamente. Esta tabela só registra roteiros executados e documentados (data, CNPJ de teste, município, resultado, evidência); nenhum está registrado ainda.

| Cenário | Estado |
| --- | --- |
| MEI (tomador PF / PJ / sem tomador) | sem roteiro registrado |
| ME/EPP do Simples Nacional | sem roteiro registrado |
| Regime regular com `IBSCBS` | sem roteiro registrado |
| Municípios (ex.: São Paulo, Uberlândia) | sem roteiro registrado |

Pré-requisito: certificado A1 de teste e acesso à Produção Restrita. Desde 01/12/2026 a Produção Restrita só aceita o layout `nt009-r1` (`FISCAL_DPS_LAYOUT=auto`). Registre aqui apenas o que for efetivamente executado (data, CNPJ de teste, município, resultado, evidência).

## Cálculo pré-emissão (`POST /v1/invoices/calculate`)

O endpoint reutiliza o motor fiscal e responde `ready`/`blocked` sem emitir.
Testes unitários e Postgres verificam o contrato, a ausência de gravações,
a paridade com o worker e o isolamento; os resultados reais da execução desta
entrega são registrados no PR. Eles não atestam aceite pela Sefin.

| Cenário externo | Estado nesta entrega |
| --- | --- |
| Cálculo pré-emissão comparado à NFS-e na Produção Restrita | sem roteiro registrado |
| Homologação fiscal de MEI/Simples 2027 | sem roteiro registrado; regras fora do escopo |

As evidências históricas da Calculadora RTC e do transporte simulado acima
permanecem com suas datas e resultados originais. Nenhuma execução externa nova
é presumida pela publicação de exemplos. Veja [exemplos](examples.md) e
[limitações](limitations.md).
