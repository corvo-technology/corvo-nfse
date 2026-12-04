# NFC-e de Goiás: configuração e aceite

GO resolve modelo 65 para a própria SEFAZ-GO. As seis operações e suas ações SOAP são
reaproveitadas das linhas modelo 55, com homologação e produção separadas. O bloqueio
`NFE_PRODUCTION_ENABLED=false` continua valendo; esta mudança não libera notas reais.

## Fontes

- [SEFAZ-GO: preparar a empresa para NFC-e](https://goias.gov.br/economia/nfc-e-nota-fiscal-do-consumidor-eletronica/):
  relaciona IE regular, e-CNPJ, DTe e credenciamento; informa que o credenciamento de NF-e também habilita NFC-e.
  A página ainda lista CSC. O Corvo usa QR v3; confirmar a regra vigente de GO para esse leiaute no aceite,
  sem presumir que a configuração de URLs dispensa requisitos do contribuinte.
- [SEFAZ-GO: NFC-e em homologação](https://goias.gov.br/economia/nota-fiscal-de-consumidor-eletronica-nfc-e-disponivel-em-ambiente-de-homologacao/):
  confirma que os serviços são os mesmos do modelo 55 e exige contribuinte ICMS, certificado e credenciamento.
- [SEFAZ-GO: URLs do QR Code](https://goias.gov.br/economia/sefaz-disponibiliza-consulta-da-nota-fiscal-eletronica-do-consumidor-por-qr-code/):
  publica os hosts `homolog.sefaz.go.gov.br` e `nfe.sefaz.go.gov.br` com caminho `/nfeweb/sites/nfce/danfeNFCe`.
- Consulta pública por chave: `https://www.sefaz.go.gov.br/nfce/consulta`, que em 03/12/2026
  respondeu 200 após redirecionar para o portal público `nfeweb.sefaz.go.gov.br`.

As publicações históricas não demonstram sozinhas aceitação do leiaute QR Code v3 atual.
As URLs HTTPS de homologação não responderam dentro do prazo na investigação de 03/12/2026.
Não foi apresentado certificado de contribuinte GO, portanto nenhum aceite SEFAZ é afirmado.

## Aceite pendente com contribuinte autorizado

1. Usar CNPJ GO, endereço completo, IE válida e credenciada e certificado A1 ICP-Brasil do emitente.
2. Manter a chave `corvo_test_`, `NFE_TEST_PROVIDER=sefaz` e a produção desabilitada.
3. Consultar status do serviço em homologação e registrar cStat/horário.
4. Validar XML modelo 65 com cUF 52, QR v3 e `urlChave` contra o XSD antes do envio.
5. Emitir venda anônima pequena e venda com consumidor identificado; exigir protocolo e cStat 100.
6. Conferir XML autorizado, DANFCE e leitura do QR com celular no ambiente correto.
7. Testar cancelamento, consulta por chave e inutilização seguindo o runbook geral.
8. Testar contingência off-line, assinatura do QR e transmissão posterior; configuração de URL
   não prova que o ambiente aceita o fluxo off-line.
9. Registrar evidências sem chave privada, senha, certificado ou dados pessoais e só então
   avaliar liberação de produção com revisão das regras e meios de pagamento vigentes de GO.

## Testes locais

`endpoints.spec.ts` verifica os seis serviços, as ações SOAP, o autorizador GO e a separação
de ambientes. `nfce-urls.spec.ts` verifica os links por UF, HTTPS e o tamanho de `urlChave`.
Esses testes não acessam a SEFAZ e não substituem o aceite acima.
