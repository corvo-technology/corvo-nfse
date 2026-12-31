import type { BlogPost } from "../types";

export const post: BlogPost = {
  slug: "reembolso-chargeback-nota-fiscal-cancelar",
  title: "Reembolso e chargeback: o que acontece com a nota fiscal, e quando cancelar",
  seoTitle: "Reembolso e chargeback: cancelar a nota fiscal?",
  description:
    "Cliente pediu reembolso ou abriu chargeback? Veja o que acontece com a nota na Corvo antes e depois de ela sair, e quando a decisão é sua.",
  publishedAt: "2026-11-27",
  updatedAt: "2026-12-30",
  cluster: "regras",
  keywords: [
    "reembolso nota fiscal",
    "chargeback nota fiscal",
    "cancelar nota fiscal reembolso",
    "devolução de venda nota fiscal",
    "estorno nota fiscal",
    "cancelamento automático nota fiscal",
  ],
  answer:
    "Na Corvo, depende de a nota já ter saído. Se ainda não saiu, o reembolso total impede a emissão. Se já saiu, o reembolso só cancela a nota sozinho se você ligar essa regra na conexão. O chargeback e a disputa, na maioria das plataformas, apenas deixam a venda marcada para você decidir. Na Hotmart, o chargeback conta como reembolso. Reembolso parcial é ignorado em algumas plataformas.",
  blocks: [
    {
      kind: "p",
      text: "O cliente pediu o dinheiro de volta. O que acontece com a nota depende de ela já ter saído ou não. Este texto explica o que a Corvo faz em cada caso, para você não ser pego de surpresa.",
    },
    {
      kind: "callout",
      tone: "warn",
      text: "Este texto explica o comportamento da Corvo. Se uma nota deve ser cancelada, e até quando, é uma questão fiscal que varia conforme o município e o estado. **Consulte o seu contador.**",
    },
    { kind: "h2", text: "Nota que ainda não saiu" },
    {
      kind: "p",
      text: "Em cada conexão, a nota sai na hora do pagamento, que é o padrão, ou de 1 a 30 dias depois. Enquanto espera, a venda aparece com a data em que a nota vai sair, e você pode usar **Não emitir** naquela nota. A nota leva a data do dia em que sai. Se a espera passar para o mês seguinte, ela conta no mês seguinte: confirme com o seu contador.",
    },
    {
      kind: "p",
      text: "Se vier um reembolso total antes de a nota sair, ela não é emitida, mesmo com a regra de cancelamento automático desligada. Não há nota para cancelar. Para isso, a plataforma precisa avisar o reembolso à Corvo: marque os eventos de reembolso nela. No Pagar.me, em pedido com mais de uma cobrança, só o cancelamento do pedido conta.",
    },
    {
      kind: "p",
      text: "Chargeback ou disputa durante a espera **não impede a nota**. A exceção é o chargeback da Hotmart, que conta como reembolso. Nas outras, a data continua valendo: se não quiser a nota, use **Não emitir**. A escolha do prazo é sua. Confirme o melhor momento com o seu contador.",
    },
    { kind: "h2", text: "Nota que já saiu: o reembolso cancela, se você ligar a regra" },
    {
      kind: "p",
      text: "Quando a plataforma avisa que uma venda foi reembolsada, a Corvo cancela a nota **se a regra de cancelamento automático estiver ligada** naquela conexão. Ela é uma regra que você liga em cada conexão. Com a regra desligada, a nota que já saiu continua valendo, e o cancelamento fica com você.",
    },
    {
      kind: "p",
      text: "Isso vale para Mercado Pago, Asaas, Stripe, AbacatePay, Hotmart, Kiwify, Eduzz e Pagar.me. Na Woovi, vale a devolução total do Pix. Na Monetizze, vale a venda devolvida. Na PushinPay, vale a cobrança cancelada depois de paga.",
    },
    { kind: "h2", text: "Chargeback e disputa: a decisão é sua" },
    {
      kind: "p",
      text: "Chargeback é quando o cliente contesta a compra com o banco ou o cartão. Enquanto a contestação não termina, você ainda não sabe se vai perder o dinheiro. Por isso, na maioria das plataformas, a Corvo **só marca a venda** e deixa a decisão com você. A tabela abaixo mostra o que acontece depois que a nota saiu.",
    },
    {
      kind: "table",
      head: ["Plataforma", "Reembolso", "Chargeback ou disputa"],
      rows: [
        ["[Mercado Pago](/pt/integrations/mercadopago)", "Cancela a nota (reembolso parcial é ignorado)", "No chargeback, a venda fica marcada para você decidir"],
        ["[Stripe](/pt/integrations/stripe)", "Cancela a nota (reembolso parcial é ignorado)", "A venda fica marcada para você decidir"],
        ["[Asaas](/pt/integrations/asaas)", "Cancela a nota (reembolso parcial é ignorado)", "Pedido de chargeback: a venda fica marcada"],
        ["[Pagar.me](/pt/integrations/pagarme)", "Cancela a nota (reembolso parcial é ignorado)", "A venda fica marcada"],
        ["[Woovi](/pt/integrations/woovi)", "Devolução total do Pix cancela a nota (parcial é ignorada)", "Não se aplica"],
        ["[AbacatePay](/pt/integrations/abacatepay)", "Cancela a nota", "A venda fica marcada para você decidir"],
        ["[PushinPay](/pt/integrations/pushinpay)", "Cobrança cancelada depois de paga cancela a nota", "Não se aplica"],
        ["[Hotmart](/pt/integrations/hotmart)", "Cancela a nota (reembolso parcial é ignorado)", "Chargeback conta como reembolso. Protesto deixa a venda marcada"],
        ["[Kiwify](/pt/integrations/kiwify)", "Cancela a nota", "A venda fica marcada para você decidir"],
        ["[Eduzz](/pt/integrations/eduzz)", "Cancela a nota (reembolso parcial é ignorado)", "A venda fica marcada para você decidir"],
        ["[Monetizze](/pt/integrations/monetizze)", "Venda devolvida cancela a nota", "A venda bloqueada (em disputa) é ignorada"],
      ],
    },
    {
      kind: "p",
      text: "O caso da Hotmart é o único hoje em que o chargeback cancela a nota como se fosse um reembolso, **se a regra estiver ligada**.",
    },
    { kind: "h2", text: "Reembolso parcial" },
    {
      kind: "p",
      text: "Se o cliente recebeu só uma parte do dinheiro de volta, a Corvo **não cancela** a nota na Woovi, na Hotmart, na Eduzz, no Pagar.me, no Mercado Pago, no Asaas e no Stripe: o aviso é ignorado. A nota que já saiu continua com o valor original, e a que ainda espera sai na data. Na PushinPay, na Kiwify, na AbacatePay e na Monetizze, a Corvo não separa parcial de total: se a plataforma avisar um reembolso, ele é tratado como total. Se o contador orientar emitir uma nota nova ou ajustar o valor, isso é feito por você.",
    },
    { kind: "h2", text: "Cancelar a nota ou deixar valer?" },
    {
      kind: "p",
      text: "Cancelar uma nota é o jeito de dizer ao governo que a venda não aconteceu. Isso faz sentido quando o dinheiro voltou para o cliente. O que não é igual para todo mundo: o **prazo** para cancelar, a necessidade de **justificativa** e o que fazer depois do prazo. Essas regras variam conforme o município. Pergunte ao contador, e ligue a regra automática só depois de entender como ela funciona no seu caso.",
    },
    {
      kind: "ul",
      items: [
        "**Reembolso pago:** o comum é cancelar a nota. Confirme o prazo do seu município.",
        "**Chargeback em andamento:** aguarde o resultado antes de decidir. A venda marcada na Corvo serve de lembrete.",
        "**Chargeback perdido:** o dinheiro saiu da sua conta. Converse com o contador sobre cancelar a nota.",
        "**Chargeback ganho:** o dinheiro ficou com você. Na dúvida, confirme com o contador antes de cancelar.",
      ],
    },
    { kind: "h2", text: "Como ligar ou desligar a regra" },
    {
      kind: "p",
      text: "A regra fica nas configurações de cada conexão, na [página de integrações](/pt/integrations). Você pode ter uma conexão com cancelamento automático e outra sem.",
    },
    {
      kind: "p",
      text: "Para infoprodutos, que têm prazo de garantia e muitos reembolsos, leia [nota fiscal para infoprodutor](/pt/blog/nota-fiscal-infoprodutor-hotmart-kiwify-eduzz-monetizze). Para conectar as plataformas de pagamento, veja [nota fiscal automática para cada venda](/pt/blog/nota-fiscal-automatica-para-cada-venda-integracoes).",
    },
    { kind: "h2", text: "E nas notas de produto?" },
    {
      kind: "p",
      text: "A NF-e e a NFC-e também se cancelam com uma justificativa. Na NF-e, a SEFAZ tem um prazo para aceitar o cancelamento, e a NFC-e não tem carta de correção. Veja [o que é NF-e](/pt/blog/o-que-e-nf-e-como-emitir-nota-fiscal-de-produto) e [o que é NFC-e](/pt/blog/o-que-e-nfc-e-cupom-fiscal-eletronico).",
    },
  ],
  faq: [
    {
      q: "O reembolso cancela a nota fiscal automaticamente?",
      a: "Se a nota já saiu, só se você ligar a regra de cancelamento automático da conexão. Com a regra desligada, ela continua valendo. Se a nota ainda não saiu, o reembolso total impede a emissão, mesmo com a regra desligada.",
    },
    {
      q: "O chargeback cancela a nota?",
      a: "Na maioria das plataformas, não: a venda só fica marcada para você decidir. Na Hotmart, o chargeback conta como reembolso e cancela a nota, se a regra estiver ligada. Se a nota ainda não saiu, só o chargeback da Hotmart impede a emissão: nas outras, use Não emitir se não quiser a nota.",
    },
    {
      q: "E se o reembolso for parcial?",
      a: "Na Woovi, na Hotmart, na Eduzz, no Pagar.me, no Mercado Pago, no Asaas e no Stripe, o reembolso parcial é ignorado: a nota não é cancelada nem deixa de sair. Na PushinPay, na Kiwify, na AbacatePay e na Monetizze, a Corvo não separa parcial de total. Fale com o contador sobre como tratar a diferença.",
    },
    {
      q: "Preciso cancelar a nota quando devolvo o dinheiro?",
      a: "Em geral, é o caminho comum, mas prazos e regras variam conforme o município. Consulte o seu contador ou a prefeitura.",
    },
    {
      q: "Posso cancelar a nota por conta própria, sem a regra automática?",
      a: "Pode. O cancelamento manual existe no painel e na API, com a justificativa. A regra automática só poupa o trabalho de fazer isso a cada reembolso.",
    },
  ],
  readNext: [
    "nota-fiscal-automatica-para-cada-venda-integracoes",
    "nota-fiscal-infoprodutor-hotmart-kiwify-eduzz-monetizze",
    "como-emitir-nota-fiscal-de-servico-nfse",
  ],
};
