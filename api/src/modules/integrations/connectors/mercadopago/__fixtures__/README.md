# Fixtures do Mercado Pago

Exemplo da documentação, **não** uma captura real: os nomes de campo vêm da doc, os valores são inventados.

- `notification-*.json`: corpo do webhook de Pagamentos (developers.mercadopago.com, Notificações > Webhooks). Só traz o id do pagamento em `data.id`.
- `payment-*.json`: resposta de `GET /v1/payments/{id}` (referência da API de pagamentos). Os campos `payer.first_name`, `payer.last_name`, `additional_info.items` e `additional_info.payer.address` não aparecem no exemplo da doc; confirmar com uma venda real.
- Assinatura (`x-signature: ts=...,v1=...`): calculada nos testes com um segredo inventado; nada aqui é uma chave real.
- Confirmar com uma venda real: unidade de `transaction_amount` (reais, decimal), `user_id` do webhook igual ao `id` de `GET /users/me`, `quantity` dos itens como texto, e se o documento do comprador vem em `payer.identification`.

## O que o conector usa além do valor e do comprador

- `operation_type`: só `regular_payment`, `recurring_payment` e `pos_payment` são venda. `money_transfer`, `account_fund`, `investment`, `money_exchange`, `cellphone_recharge` e `payment_addition` ficam bloqueados (`seller_not_issuer`), sem pedir nada ao cliente. Sem o campo, o pagamento é tratado como venda.
- `collector_id`: quem recebeu. Se for outra conta que não a da conexão (`id` de `GET /users/me`), não emite.
- `status_detail: partially_refunded`: reembolso parcial, a venda continua paga.
- `status: in_mediation`: reclamação aberta; conta como `pending`, não marca nem cancela.
- Confirmar com uma venda real: `operation_type` e `collector_id` de um Pix recebido por transferência e de uma venda no Checkout e na maquininha, e o `status_detail` de um reembolso parcial.
