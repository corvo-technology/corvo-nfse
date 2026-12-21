# Fixtures da Woovi

Montados a partir da documentação (developers.woovi.com, exemplo `webhook-charge-payload`), **não** de uma captura real:
os nomes de campo vêm da doc, os valores são inventados. Confirmar com um webhook real do sandbox antes de produção:

- `charge.value` em centavos (a doc da API de cobrança diz centavos; a página do evento não diz).
- `customer.taxID`: string ou objeto `{ taxID, type }` (o conector aceita os dois).
- Formato do evento de teste do cadastro do webhook (não documentado; o conector trata como teste qualquer corpo sem `event`).
- Reembolso (`refund-sent-confirmed.json`, `refund-legacy.json`): montados dos exemplos da doc (`PIX_TRANSACTION_REFUND_SENT_CONFIRMED` e o antigo `OPENPIX:TRANSACTION_REFUND_RECEIVED`), com valores inventados. **Confirmar com um reembolso real do sandbox:**
  - que `originalTransaction.endToEndId` do aviso de reembolso é igual a `pix.endToEndId` do `OPENPIX:CHARGE_COMPLETED` do mesmo pagamento (é assim que a Corvo liga o reembolso à venda; se não bater, o aviso fica `ignored` com `refund_sale_not_found` e nada é cancelado);
  - que `refundTransaction.partial` existe e vale `true` em reembolso parcial;
  - se o aviso antigo ainda é enviado.
- Pix Automático (`pix-automatic-cobr-completed.json`): montado da página "Listagem dos Webhooks" (campos `value`, `installmentNumber`, `createdAt` e o objeto `cobr` com `identifierId`, `recurrencyId`, `endToEndId`) mais `globalID`/`paymentSubscriptionGlobalID`, que o módulo de cobrança da Corvo já lê. **Confirmar com uma parcela real do sandbox:** o nome do identificador único da parcela; se `value` vem em centavos; se `cobr.endToEndId` é o mesmo `originalTransaction.endToEndId` do reembolso daquela parcela; e que o aviso não traz dados do pagador (sem eles a venda vai para "completar dados").
- Resposta da API (`api-transaction-installment.json`): montada dos tipos do SDK oficial da Woovi (`@woovi/node-sdk`, recurso `transactions.get` = `GET /api/v1/transaction/{id}`), com valores inventados. **Confirmar com uma chamada real do sandbox:** que `{id}` aceita o `endToEndId` do Pix (a página oficial da API estava inacessível ao escrever isto; por isso o cliente só usa a resposta se ela trouxer o mesmo `endToEndId` perguntado) e qual dos três campos (`charge.customer`, `customer`, `payer`) traz o dono da assinatura numa parcela do Pix Automático.
