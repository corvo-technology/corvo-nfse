# Fixtures da Pagar.me (API v5)

Montados a partir da documentação, **não** de uma captura real.

- `order-paid.json`: exemplo da documentação (docs.pagar.me/reference/exemplo-de-webhook-1), reduzido (sem `card` e `gateway_response`).
- `charge-chargedback.json`: exemplo da documentação (docs.pagar.me/page/chargeback-novo-status-na-cobrança), condensado.
- `order-paid-cnpj.json`, `order-paid-two-charges.json`, `charge-refunded.json`, `order-canceled.json`: montados a partir do formato documentado (pedido e cobrança); valores inventados.
- `chargeback-received.json`: suposição, sem exemplo na documentação.

Eventos: docs.pagar.me/reference/eventos-de-webhook-1. A Pagar.me descontinuou `charge.chargedback` em favor de `chargeback.received` (migração até 30/09/2026): o conector ainda lê os dois, mas só pede o novo.

O exemplo de `order.paid` não traz `customer.document_type` nem `customer.address`: traz `customer.type` e `shipping.address`.

**Pedido com mais de uma cobrança paga** (por exemplo, dois cartões): a venda não é ligada a nenhuma cobrança. Reembolso ou chargeback de uma delas aparece nos avisos da conexão como venda não encontrada (`refund_sale_not_found`) e não cancela nem marca a venda. Só `order.canceled` alcança a venda. Se todas as cobranças forem devolvidas sem o pedido ser cancelado, a nota precisa ser cancelada por uma pessoa.

**A confirmar com uma venda real:**

- Se o webhook leva `document_type` (CPF/CNPJ) e `address` no comprador.
- Autenticação: a documentação v5 não descreve assinatura nem usuário/senha do webhook. O conector exige o segredo na URL e confere o Basic Auth quando a chamada o traz.
- Formato do `chargeback.received`: aceitamos `data.charge.id`, `data.charge_id` ou `data.id` de cobrança (`ch_...`).
- Se `charge.refunded` só vem em reembolso total (o parcial é `charge.partial_canceled`, ignorado).
- Se devolver todas as cobranças de um pedido com várias gera `order.canceled`.
