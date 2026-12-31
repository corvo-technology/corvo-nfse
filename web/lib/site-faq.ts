import { COMPANY_NAME, COMPANY_TAX_ID } from "@/lib/company";
import fileMunicipalities from "@/lib/docs/data/nfse-municipios.json";
import { INTEGRATION_PLATFORMS } from "@/lib/integrations-catalog";
import type { MunicipalityData } from "@/lib/nfse-municipalities";
import { nfeProductionEnabled } from "@/lib/nfe-availability";
import { AVULSO_MIN_UNITS, AVULSO_UNIT_CENTS, PLANS, planNotes } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { REPO_URL, SELF_HOSTING_URL } from "@/lib/repo";
import { SDKS } from "@/lib/sdks";
import { SITE_URL, pageUrl, type SeoLocale } from "@/lib/seo";

/**
 * The site-wide FAQ (/pt/faq and /en/faq): direct answers to what people and AI assistants ask about
 * Corvo. One data module feeds the visible page, the schema.org FAQPage, llms.txt and llms-full.txt, so
 * they always say the same thing. Every answer is backed by the pricing catalog, the integration list,
 * the municipality table, the docs pages, the README, SELF_HOSTING.md or the MCP server instructions;
 * numbers that can change (prices, plans, integrations, municipalities) are read from their source.
 */
export const FAQ_PATH = "/faq";

/** What the municipality answers quote. Pages pass the list in use; without it, the repository file. */
export type MunicipalityFacts = Pick<MunicipalityData, "counts" | "source">;

export interface FaqLink {
  label: string;
  url: string;
}

export interface SiteFaqItem {
  /** Anchor id (the same in both languages): `/pt/faq#preco`. */
  id: string;
  question: string;
  answer: string;
  link?: FaqLink;
}

export interface SiteFaqSection {
  id: string;
  title: string;
  items: SiteFaqItem[];
}

interface Text {
  pt: string;
  en: string;
}
interface RawItem {
  id: string;
  q: Text;
  a: Text;
  /** Where the answer goes deeper: a page of the site (`path`) or an outside URL. */
  link?: { path?: string; url?: string; label: Text };
}
interface RawSection {
  id: string;
  title: Text;
  items: RawItem[];
}

const number = (locale: SeoLocale, value: number) => new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US").format(value);
const dateOf = (locale: SeoLocale, iso: string) => (locale === "pt" ? iso.split("-").reverse().join("/") : iso);
const listOf = (locale: SeoLocale, names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${locale === "pt" ? "e" : "and"} ${names[names.length - 1]}`;

const names = (group: "pay" | "info") => INTEGRATION_PLATFORMS.filter((p) => p.group === group && p.status === "live").map((p) => p.name);
const soon = () => INTEGRATION_PLATFORMS.filter((p) => p.status === "soon").map((p) => p.name);

/** Price figures from the plan catalog, in both languages (BRL has the same format in both). */
function prices() {
  const monthly = PLANS.map((plan) => plan.monthlyCents);
  const solo = PLANS[0];
  return {
    from: brl(Math.min(...monthly)),
    to: brl(Math.max(...monthly)),
    soloNotes: (locale: SeoLocale) => planNotes(solo, locale),
    unit: brl(AVULSO_UNIT_CENTS),
    min: AVULSO_MIN_UNITS,
    soloAnnual: brl(solo.annualMonthlyCents),
    plans: (locale: SeoLocale) => listOf(locale, PLANS.map((plan) => `${plan.slug.charAt(0).toUpperCase()}${plan.slug.slice(1)} (${planNotes(plan, locale)}, ${brl(plan.monthlyCents)})`)),
  };
}

/** `live`: NF-e and NFC-e issue in production (NFE_PRODUCTION_ENABLED), which changes one answer. */
function rawSections(live: boolean, municipalities: MunicipalityFacts): RawSection[] {
  const p = prices();
  const payNames = names("pay");
  const infoNames = names("info");
  const comingSoon = soon();
  const one = comingSoon.length === 1;
  const comingSoonNote = comingSoon.length === 0 ? { pt: "", en: "" } : {
    pt: `${listOf("pt", comingSoon)} ainda não ${one ? "está" : "estão"} no ar.`,
    en: `${listOf("en", comingSoon)} ${one ? "is" : "are"} not live yet.`,
  };
  const sdkNames = SDKS.map((sdk) => sdk.name);
  const m = municipalities.counts;
  const asOf = municipalities.source.date;

  return [
    {
      id: "sobre",
      title: { pt: "Sobre a Corvo", en: "About Corvo" },
      items: [
        {
          id: "o-que-e",
          q: { pt: "O que é a Corvo?", en: "What is Corvo?" },
          a: {
            pt: "A Corvo é uma API de nota fiscal para o Brasil: você envia os dados da venda e ela emite a NFS-e (nota de serviço), a NF-e (nota de produto) e a NFC-e (cupom fiscal do caixa) de empresas MEI e do Simples Nacional. Dá para usar pelo painel, pela API REST ou pedindo a um assistente de IA, pelo MCP. As 5 primeiras notas são grátis.",
            en: "Corvo is an invoice API for Brazil: you send the sale data and it issues the NFS-e (service invoice), the NF-e (goods invoice) and the NFC-e (retail receipt) for MEI and Simples Nacional companies. You can use it from the dashboard, the REST API, or by asking an AI assistant through MCP. The first 5 invoices are free.",
          },
          link: { path: "/docs", label: { pt: "Ver a documentação", en: "Read the documentation" } },
        },
        {
          id: "para-que-serve",
          q: { pt: "Para que serve a Corvo?", en: "What is Corvo for?" },
          a: {
            pt: "A Corvo serve para emitir nota fiscal sem montar a integração com o governo. Ela cadastra a empresa, guarda o certificado digital A1, calcula os tributos antes de emitir, envia a nota à Receita ou à SEFAZ, acompanha cada mudança de status e entrega o PDF e o XML por link, webhook ou e-mail.",
            en: "Corvo is for issuing invoices without building the integration with the government yourself. It registers the company, stores the A1 digital certificate, calculates the taxes before issuing, sends the invoice to the Receita or the SEFAZ, tracks every status change and delivers the PDF and XML by link, webhook or email.",
          },
          link: { path: "/start", label: { pt: "Ver o guia de início", en: "See the getting-started guide" } },
        },
        {
          id: "quem-esta-por-tras",
          q: { pt: "Quem está por trás da Corvo?", en: "Who is behind Corvo?" },
          a: {
            pt: `A Corvo é operada pela ${COMPANY_NAME} (CNPJ ${COMPANY_TAX_ID}), conforme os Termos de uso. O código é público no GitHub, na organização corvo-technology, e o contato é contato@corvo.tech.`,
            en: `Corvo is operated by ${COMPANY_NAME} (CNPJ ${COMPANY_TAX_ID}), as stated in the Terms of service. The code is public on GitHub, in the corvo-technology organization, and the contact is contato@corvo.tech.`,
          },
          link: { path: "/terms", label: { pt: "Ler os Termos de uso", en: "Read the Terms of service" } },
        },
        {
          id: "codigo-aberto",
          q: { pt: "A Corvo é código aberto?", en: "Is Corvo open source?" },
          a: {
            pt: "Sim, a Corvo é código aberto. A API, o processador de notas e o painel são públicos no GitHub sob a licença AGPL-3.0, e você pode ler o código, abrir issues e enviar pull requests.",
            en: "Yes, Corvo is open source. The API, the invoice processor and the dashboard are public on GitHub under the AGPL-3.0 license, and you can read the code, open issues and send pull requests.",
          },
          link: { url: REPO_URL, label: { pt: "Ver o código no GitHub", en: "See the code on GitHub" } },
        },
        {
          id: "auto-hospedagem",
          q: { pt: "Posso rodar a Corvo no meu próprio servidor?", en: "Can I run Corvo on my own server?" },
          a: {
            pt: "Sim, a Corvo pode ser hospedada por você com Docker Compose, de graça: você paga só o seu servidor e cuida de e-mail, armazenamento de arquivos (S3), HTTPS e atualizações. O serviço em corvo.tech (Corvo Cloud) roda o mesmo projeto e cuida de servidor, certificados, atualizações e cobrança. Numa instalação própria, a emissão de NF-e e NFC-e em produção vem desligada até você ligar NFE_PRODUCTION_ENABLED=true.",
            en: "Yes, you can host Corvo yourself with Docker Compose, for free: you only pay for your server and take care of email, file storage (S3), HTTPS and updates. The service at corvo.tech (Corvo Cloud) runs the same project and handles the server, certificates, updates and billing. On your own installation, NF-e and NFC-e production issuing is off until you set NFE_PRODUCTION_ENABLED=true.",
          },
          link: { url: SELF_HOSTING_URL, label: { pt: "Ver o guia de self-hosting", en: "See the self-hosting guide" } },
        },
        {
          id: "seguranca",
          q: { pt: "A Corvo é segura? Como ela guarda o certificado digital?", en: "Is Corvo secure? How does it store the digital certificate?" },
          a: {
            pt: "A Corvo guarda o certificado digital e a senha dele com criptografia AES-256-GCM e nunca devolve a senha. As chaves de API são verificadas por hash (a chave completa só aparece na criação), as conexões usam HTTPS, os webhooks vão assinados com HMAC-SHA256 e os ambientes de teste e produção são separados. Por ser código aberto, qualquer pessoa pode auditar o código.",
            en: "Corvo stores the digital certificate and its password with AES-256-GCM encryption and never returns the password. API keys are checked by hash (the full key is shown only when it is created), connections use HTTPS, webhooks are signed with HMAC-SHA256, and the test and production environments are separate. Because it is open source, anyone can audit the code.",
          },
          link: { path: "/security", label: { pt: "Ver a página de segurança", en: "See the security page" } },
        },
      ],
    },
    {
      id: "para-quem",
      title: { pt: "Para quem é a Corvo", en: "Who Corvo is for" },
      items: [
        {
          id: "para-quem-e",
          q: { pt: "Para quem a Corvo é feita?", en: "Who is Corvo for?" },
          a: {
            pt: "A Corvo é feita para empresas MEI e do Simples Nacional que precisam emitir nota fiscal, para desenvolvedores, SaaS e ERPs que emitem nota em nome delas e para contadores que cuidam de várias empresas. Outros regimes tributários não são atendidos.",
            en: "Corvo is built for MEI and Simples Nacional companies that need to issue invoices, for developers, SaaS products and ERPs that issue invoices on their behalf, and for accountants who look after many companies. Other tax regimes are not supported.",
          },
        },
        {
          id: "mei",
          q: { pt: "A Corvo emite nota fiscal para MEI?", en: "Does Corvo issue invoices for MEI?" },
          a: {
            pt: "Sim, a Corvo emite NFS-e, NF-e e NFC-e para MEI. O MEI não informa alíquota nenhuma: a Corvo calcula o resto antes de emitir. O painel também mostra quanto do teto anual do MEI já foi usado, só como aviso, sem nunca impedir a emissão. Para emitir notas reais, a empresa precisa do certificado digital A1.",
            en: "Yes, Corvo issues NFS-e, NF-e and NFC-e for MEI. A MEI does not enter any tax rate: Corvo calculates the rest before issuing. The dashboard also shows how much of the yearly MEI revenue limit has been used, only as a warning that never blocks issuing. To issue real invoices, the company needs the A1 digital certificate.",
          },
        },
        {
          id: "simples-nacional",
          q: { pt: "A Corvo atende empresas do Simples Nacional? E Lucro Presumido?", en: "Does Corvo serve Simples Nacional companies? What about Lucro Presumido?" },
          a: {
            pt: "A Corvo atende ME e EPP do Simples Nacional, mas não atende Lucro Presumido nem Lucro Real: outros regimes são recusados. Ao cadastrar a empresa, você informa uma vez a alíquota efetiva do Simples (a do PGDAS-D), que vai em toda NFS-e. A Corvo não gera a guia do DAS.",
            en: "Corvo serves ME and EPP companies in Simples Nacional, but not Lucro Presumido or Lucro Real: other regimes are refused. When you register the company you enter its effective Simples rate once (the one from the PGDAS-D), and it goes on every NFS-e. Corvo does not generate the DAS payment slip.",
          },
        },
        {
          id: "desenvolvedores",
          q: { pt: "Desenvolvedores e SaaS podem usar a Corvo para emitir nota dos clientes?", en: "Can developers and SaaS products use Corvo to issue their customers' invoices?" },
          a: {
            pt: "Sim, a Corvo foi pensada para quem programa. Ela tem API REST com contrato OpenAPI, SDKs oficiais, webhooks e ambiente de teste grátis. Uma conta pode ter várias empresas emissoras, cada uma com o seu certificado e o seu consumo: os planos recorrentes têm empresas ilimitadas, e só com notas avulsas a conta tem 1 empresa.",
            en: "Yes, Corvo was designed for people who write code. It has a REST API with an OpenAPI contract, official SDKs, webhooks and a free test environment. One account can hold many issuer companies, each with its own certificate and its own usage: the recurring plans have unlimited companies, and with single invoices only the account has 1 company.",
          },
          link: { path: "/docs/sdks", label: { pt: "Ver os SDKs", en: "See the SDKs" } },
        },
        {
          id: "contadores",
          q: { pt: "Um contador pode usar a Corvo para emitir nota de vários clientes?", en: "Can an accountant use Corvo to issue invoices for many clients?" },
          a: {
            pt: "Sim, no modo escritório da Corvo o contador sobe o certificado de procurador uma vez e emite NFS-e de várias empresas clientes que deram procuração eletrônica na Receita, cadastrando até 100 CNPJs por vez. O modo vem desligado, vale só para NFS-e (NF-e e NFC-e exigem o certificado de cada empresa) e a Corvo não confere a procuração antes: quem confere é o governo, na hora de emitir.",
            en: "Yes, in Corvo's office mode the accountant uploads a procurator certificate once and issues NFS-e for many client companies that granted an electronic power of attorney at the Receita, registering up to 100 CNPJs at a time. The mode is off by default, works for NFS-e only (NF-e and NFC-e need each company's own certificate), and Corvo does not check the power of attorney first: the government checks it when the invoice is issued.",
          },
          link: { path: "/accountants", label: { pt: "Ver a página para contadores", en: "See the page for accountants" } },
        },
        {
          id: "plataformas",
          q: { pt: "Quem vende por Stripe, Hotmart, Kiwify ou Woovi consegue emitir a nota automaticamente?", en: "Can sellers on Stripe, Hotmart, Kiwify or Woovi issue invoices automatically?" },
          a: {
            pt: `Sim, a Corvo se conecta a ${listOf("pt", payNames)} (pagamentos) e a ${listOf("pt", infoNames)} (infoprodutos). Cada pagamento aprovado vira uma NFS-e sozinho, sem código, e um reembolso pode cancelar a nota se você ligar essa regra. ${comingSoonNote.pt}`.trimEnd(),
            en: `Yes, Corvo connects to ${listOf("en", payNames)} (payments) and to ${listOf("en", infoNames)} (digital products). Each approved payment becomes an NFS-e by itself, with no code, and a refund can cancel the invoice if you turn that rule on. ${comingSoonNote.en}`.trimEnd(),
          },
          link: { path: "/integrations", label: { pt: "Ver as integrações", en: "See the integrations" } },
        },
      ],
    },
    {
      id: "preco",
      title: { pt: "Preço e cobrança", en: "Pricing and billing" },
      items: [
        {
          id: "quanto-custa",
          q: { pt: "Quanto custa emitir nota fiscal pela Corvo?", en: "How much does it cost to issue invoices with Corvo?" },
          a: {
            pt: `Os planos da Corvo custam de ${p.from} a ${p.to} por mês. O Solo inclui ${p.soloNotes("pt")}; o Escala, notas ilimitadas, sob a política de uso justo. Sem plano, cada nota avulsa custa ${p.unit} e vale 1 nota de serviço, ou 10 NF-e ou cupons, a partir de ${p.min} avulsas. As 5 primeiras notas são grátis, sem cartão, e não há cobrança de excedente.`,
            en: `Corvo plans cost from ${p.from} to ${p.to} a month. Solo includes ${p.soloNotes("en")}; Escala, unlimited invoices, under the fair use policy. Without a plan, each single invoice costs ${p.unit} and is worth 1 service invoice, or 10 NF-e or receipts, starting at ${p.min} single invoices. The first 5 invoices are free, with no card, and there is no overage billing.`,
          },
          link: { path: "/pricing", label: { pt: "Ver os preços", en: "See the pricing" } },
        },
        {
          id: "notas-gratis",
          q: { pt: "A Corvo tem notas grátis?", en: "Does Corvo have free invoices?" },
          a: {
            pt: "Sim, as 5 primeiras notas de produção da Corvo são grátis. Cada pessoa recebe essas 5 notas uma única vez, sem cartão e sem plano. O ambiente de teste (homologação) também é grátis e sem limite, e as notas de teste não usam notas do saldo.",
            en: "Yes, the first 5 production invoices on Corvo are free. Each person gets those 5 invoices one time only, with no card and no plan. The test environment (homologação) is also free and unlimited, and test invoices do not use up your balance.",
          },
        },
        {
          id: "planos",
          q: { pt: "Quais são os planos da Corvo?", en: "What are Corvo's plans?" },
          a: {
            pt: `A Corvo tem ${PLANS.length} planos: ${p.plans("pt")}. No plano anual você paga 12 meses de uma vez e tem 30% de desconto (o Solo sai a ${p.soloAnnual} por mês). Todos têm empresas ilimitadas, envio da nota por e-mail, agentes de IA via MCP, webhooks e download de XML e PDF.`,
            en: `Corvo has ${PLANS.length} plans: ${p.plans("en")}. On the annual plan you pay 12 months at once and get 30% off (Solo comes to ${p.soloAnnual} a month). All of them include unlimited companies, invoice email delivery, AI agents through MCP, webhooks and XML and PDF downloads.`,
          },
          link: { path: "/pricing", label: { pt: "Comparar os planos", en: "Compare the plans" } },
        },
        {
          id: "notas-avulsas",
          q: { pt: "Posso comprar só as notas que usar, sem plano?", en: "Can I buy only the invoices I use, without a plan?" },
          a: {
            pt: `Sim, a Corvo vende notas avulsas, sem plano e sem mensalidade, a ${p.unit} cada, a partir de ${p.min} por compra. Cada avulsa vale 1 nota de serviço, ou 10 NF-e ou cupons. As avulsas não expiram e são usadas quando a cota do tipo acaba. Sem plano, a conta tem 1 empresa.`,
            en: `Yes, Corvo sells single invoices, with no plan and no monthly fee, at ${p.unit} each, starting at ${p.min} per purchase. Each one is worth 1 service invoice, or 10 NF-e or receipts. Single invoices never expire and are used when the quota of that type runs out. Without a plan, the account has 1 company.`,
          },
        },
        {
          id: "o-que-conta-como-nota",
          q: { pt: "O que conta como uma nota na Corvo?", en: "What counts as one invoice on Corvo?" },
          a: {
            pt: "Na Corvo, cada NFS-e, NF-e ou NFC-e autorizada em produção usa uma nota do saldo. Se a emissão for rejeitada ou falhar, a nota volta para o saldo. Cancelar uma nota já emitida não devolve a nota.",
            en: "On Corvo, each NFS-e, NF-e or NFC-e authorized in production uses one invoice from your balance. If the issuing is rejected or fails, the invoice goes back to the balance. Cancelling an invoice that was already issued does not give the invoice back.",
          },
        },
        {
          id: "acabou-o-limite",
          q: { pt: "O que acontece na Corvo quando o limite do plano acaba?", en: "What happens on Corvo when the plan limit runs out?" },
          a: {
            pt: "Na Corvo, as notas de serviço e as NF-e/NFC-e têm cotas separadas. Quando uma acaba, valem as notas avulsas; sem elas, a emissão daquele tipo é bloqueada até o plano renovar, você trocar de plano ou comprar, e nada é cobrado a mais por conta própria. O Escala não tem limite. As notas do plano não passam para o mês seguinte; as avulsas não expiram.",
            en: "On Corvo, service invoices and NF-e/NFC-e have separate quotas. When one runs out, single invoices pay; without them, issuing that type is blocked until the plan renews, you change plan or you buy more, and nothing extra is charged on its own. Escala has no limit. Plan invoices do not carry over to the next month; single invoices never expire.",
          },
        },
        {
          id: "formas-de-pagamento",
          q: { pt: "Quais são as formas de pagamento da Corvo?", en: "How can I pay Corvo?" },
          a: {
            pt: "A Corvo aceita cartão e Pix. O plano mensal renova sozinho, no cartão ou no Pix Automático; o plano anual e as notas avulsas são pagos uma vez, no cartão ou no Pix. O plano só ativa depois que o pagamento é confirmado.",
            en: "Corvo accepts card and Pix. The monthly plan renews by itself, on the card or on Pix Automático; the annual plan and single invoices are paid once, by card or Pix. The plan only starts after the payment is confirmed.",
          },
        },
        {
          id: "cancelar-plano",
          q: { pt: "Posso cancelar o plano da Corvo?", en: "Can I cancel my Corvo plan?" },
          a: {
            pt: "Sim, você pode cancelar o plano da Corvo. O cancelamento vale ao final do período já pago, sem ajuste proporcional, e você mantém o plano até lá. No Pix Automático, cancelar pelo painel interrompe as próximas cobranças.",
            en: "Yes, you can cancel your Corvo plan. The cancellation takes effect at the end of the period you already paid, with no proration, and you keep the plan until then. On Pix Automático, cancelling in the dashboard stops the next charges.",
          },
        },
      ],
    },
    {
      id: "nfse",
      title: { pt: "NFS-e: nota fiscal de serviço", en: "NFS-e: service invoices" },
      items: [
        {
          id: "padrao-nacional",
          q: { pt: "O que é a NFS-e no padrão nacional (Emissor Nacional)?", en: "What is the NFS-e on the national standard (Emissor Nacional)?" },
          a: {
            pt: "A NFS-e no padrão nacional é a nota de serviço emitida no sistema único do governo, o Emissor Nacional, em vez de no sistema de cada prefeitura, e a Corvo emite por esse ambiente da Receita Federal. O MEI emite no padrão nacional desde 1º de setembro de 2023 (para quem presta serviço a outra empresa), e a ME e a EPP do Simples Nacional, desde 1º de novembro de 2026.",
            en: "The NFS-e on the national standard is the service invoice issued in the government's single system, the Emissor Nacional, instead of in each city's own system, and Corvo issues through that Receita Federal environment. MEI have issued on the national standard since September 1, 2023 (when serving another company), and ME and EPP in Simples Nacional since November 1, 2026.",
          },
          link: { path: "/docs/municipalities", label: { pt: "Ver os municípios", en: "See the municipalities" } },
        },
        {
          id: "municipios",
          q: { pt: "A Corvo atende o município da minha empresa?", en: "Does Corvo serve my company's municipality?" },
          a: {
            pt: `A Corvo emite pelo ambiente nacional da Receita, então atende os municípios que estão nele. A lista oficial traz ${number("pt", m.total)} municípios (posição de ${dateOf("pt", asOf)}): ${number("pt", m.emissorNacional)} no Emissor Nacional, ${number("pt", m.ambienteNacional)} que só compartilham as notas com o ambiente nacional e ${number("pt", m.naoAtivo)} com convênio ainda não ativo. MEI e Simples Nacional emitem pelo emissor nacional por regra federal. Estar na lista não garante que toda nota seja aceita: quem decide é a Receita.`,
            en: `Corvo issues through the Receita's national environment, so it serves the municipalities that are in it. The official list has ${number("en", m.total)} municipalities (as of ${asOf}): ${number("en", m.emissorNacional)} on the Emissor Nacional, ${number("en", m.ambienteNacional)} that only share their invoices with the national environment, and ${number("en", m.naoAtivo)} whose agreement is not active yet. MEI and Simples Nacional issue through the national issuer by federal rule. Being on the list does not guarantee every invoice is accepted: the Receita decides.`,
          },
          link: { path: "/docs/municipalities", label: { pt: "Buscar o meu município", en: "Search my municipality" } },
        },
        {
          id: "certificado-a1",
          q: { pt: "Preciso de certificado digital A1 para usar a Corvo?", en: "Do I need an A1 digital certificate to use Corvo?" },
          a: {
            pt: "Sim, para emitir pela Corvo a empresa precisa do certificado digital A1 (arquivo .pfx ou .p12), inclusive para a nota de teste, que sai de verdade na Produção Restrita da Sefin. A Corvo só aceita A1 emitido por autoridade ICP-Brasil e guarda o arquivo e a senha criptografados. No portal do governo, o MEI entra com a conta gov.br prata ou ouro e não precisa de certificado.",
            en: "Yes, to issue through Corvo the company needs the A1 digital certificate (a .pfx or .p12 file), even for a test invoice, which really goes through the Sefin's Produção Restrita. Corvo only accepts A1 certificates from an ICP-Brasil authority and stores the file and its password encrypted. On the government portal, a MEI signs in with a silver or gold gov.br account and needs no certificate.",
          },
          link: { path: "/docs/certificates", label: { pt: "Ver como enviar o certificado", en: "See how to upload the certificate" } },
        },
        {
          id: "homologacao-e-producao",
          q: { pt: "Qual a diferença entre homologação (teste) e produção na Corvo?", en: "What is the difference between homologação (test) and production on Corvo?" },
          a: {
            pt: "Na Corvo, o ambiente de teste (homologação) emite sem valor fiscal e é grátis, e a produção emite nota real e usa uma nota do seu saldo. A chave de API decide o ambiente: corvo_test_ para teste e corvo_live_ para produção. Empresas e certificados são separados por ambiente, então ao ir para produção você cadastra a empresa e envia o certificado de novo.",
            en: "On Corvo, the test environment (homologação) issues with no fiscal value and is free, while production issues a real invoice and uses one invoice from your balance. The API key decides the environment: corvo_test_ for test and corvo_live_ for production. Companies and certificates are separate per environment, so when you move to production you register the company and upload the certificate again.",
          },
          link: { path: "/docs", label: { pt: "Ver o início rápido", en: "See the quickstart" } },
        },
        {
          id: "cancelar-nfse",
          q: { pt: "Como cancelar uma NFS-e na Corvo?", en: "How do I cancel an NFS-e on Corvo?" },
          a: {
            pt: "Na Corvo, você cancela uma NFS-e pelo painel, pela API (POST /v1/invoices/:id/cancel, com um motivo) ou pelo assistente de IA. Uma nota autorizada fica como cancelando enquanto o evento vai à Sefin, e o resultado chega por webhook. Para uma nota já emitida é preciso uma descrição de 15 a 255 caracteres, e cancelar não devolve a nota ao saldo.",
            en: "On Corvo, you cancel an NFS-e from the dashboard, the API (POST /v1/invoices/:id/cancel, with a reason) or the AI assistant. An authorized invoice shows as cancelling while the event goes to the Sefin, and the result arrives by webhook. An invoice that was already issued needs a description of 15 to 255 characters, and cancelling does not give the invoice back to the balance.",
          },
        },
        {
          id: "substituir-nfse",
          q: { pt: "Como substituir uma NFS-e já emitida na Corvo?", en: "How do I replace an NFS-e that was already issued on Corvo?" },
          a: {
            pt: "Na Corvo, você emite uma nota substituta pelo POST /v1/invoices/:id/substitute, com uma descrição de 15 a 255 caracteres. Só a descrição do serviço, o número do pedido e as observações podem mudar: para MEI e Simples Nacional, a Sefin recusa substituta que mude o cliente, a data de competência ou o valor. A original só vira cancelada depois que a substituta é autorizada, e a substituta usa uma nota do saldo.",
            en: "On Corvo, you issue a substitute invoice with POST /v1/invoices/:id/substitute, with a description of 15 to 255 characters. Only the service description, the purchase order and the notes can change: for MEI and Simples Nacional, the Sefin refuses a substitute that changes the customer, the competence date or the amount. The original only becomes cancelled after the substitute is authorized, and the substitute uses one invoice from the balance.",
          },
        },
        {
          id: "numeracao",
          q: { pt: "Já emiti pelo portal do governo: como funciona a numeração das notas na Corvo?", en: "I already issued on the government portal: how does invoice numbering work on Corvo?" },
          a: {
            pt: "A Corvo numera as notas (o número da DPS) em sequência, por empresa e por série. Se a empresa já emitia pelo portal do governo, informe o próximo número nas configurações da empresa para não repetir. A Corvo consulta o governo na primeira nota de uma empresa e de novo sempre que um número se mostra já usado, e pula para o próximo livre. Se todos os 10 números consultados estiverem usados, ela pede que você confirme a numeração.",
            en: "Corvo numbers invoices (the DPS number) in sequence, per company and per series. If the company already issued on the government portal, enter the next number in the company settings so it is not repeated. Corvo checks with the government on a company's first invoice and again whenever a number turns out to be already used, and skips to the next free one. If all 10 numbers it checks are used, it asks you to confirm the numbering.",
          },
        },
      ],
    },
    {
      id: "nfe-nfce",
      title: { pt: "NF-e e NFC-e: nota fiscal de produto", en: "NF-e and NFC-e: goods invoices" },
      items: [
        {
          id: "tipos-de-nota",
          q: { pt: "Quais tipos de nota fiscal a Corvo emite?", en: "Which types of invoice does Corvo issue?" },
          a: {
            pt: "A Corvo emite NFS-e (nota de serviço, pelo padrão nacional), NF-e (nota de produto, modelo 55) e NFC-e (cupom fiscal de venda ao consumidor, modelo 65). Os três tipos usam a mesma rota da API (POST /v1/invoices, com o campo type), a mesma chave e o mesmo crédito: uma chamada sem type é uma NFS-e.",
            en: "Corvo issues the NFS-e (service invoice, on the national standard), the NF-e (goods invoice, model 55) and the NFC-e (retail consumer receipt, model 65). All three use the same API route (POST /v1/invoices, with the type field), the same key and the same credit: a request without type is an NFS-e.",
          },
          link: { path: "/nf-e", label: { pt: "Conhecer a NF-e", en: "Learn about the NF-e" } },
        },
        {
          id: "nfe-nfce-producao",
          q: { pt: "A NF-e e a NFC-e da Corvo já emitem em produção? Em quais estados?", en: "Do Corvo's NF-e and NFC-e issue in production yet? In which states?" },
          a: live
            ? {
                pt: "Sim, a NF-e e a NFC-e da Corvo já emitem em produção, com valor fiscal. A NF-e funciona em todos os estados, pela SEFAZ de cada um ou pela SVRS. A NFC-e tem endereços cadastrados em todos os estados, menos AM e MA; isso não garante a autorização, então teste no seu em homologação. Nos dois casos a empresa precisa de inscrição estadual habilitada na SEFAZ e do certificado A1 próprio.",
                en: "Yes, Corvo's NF-e and NFC-e already issue in production, with fiscal value. The NF-e works in every state, through each state's SEFAZ or the SVRS. The NFC-e has its addresses configured in every state except AM and MA; that does not guarantee authorization, so test yours in homologação. In both cases the company needs a state registration enabled at the SEFAZ and its own A1 certificate.",
              }
            : {
                pt: "A NF-e e a NFC-e da Corvo funcionam em teste (homologação), sem valor fiscal; nesta instalação a produção está desligada e é ligada com NFE_PRODUCTION_ENABLED=true. A NF-e funciona em todos os estados, pela SEFAZ de cada um ou pela SVRS. A NFC-e tem endereços cadastrados em todos os estados, menos AM e MA; isso não garante a autorização, então teste no seu em homologação. Nos dois casos a empresa precisa de inscrição estadual habilitada na SEFAZ e do certificado A1 próprio.",
                en: "Corvo's NF-e and NFC-e work in test (homologação), with no fiscal value; on this installation production is off and is turned on with NFE_PRODUCTION_ENABLED=true. The NF-e works in every state, through each state's SEFAZ or the SVRS. The NFC-e has its addresses configured in every state except AM and MA; that does not guarantee authorization, so test yours in homologação. In both cases the company needs a state registration enabled at the SEFAZ and its own A1 certificate.",
              },
          link: { path: "/nfc-e", label: { pt: "Conhecer a NFC-e", en: "Learn about the NFC-e" } },
        },
        {
          id: "csosn-simples-mei",
          q: { pt: "Quais regimes e CSOSN a Corvo aceita na NF-e e na NFC-e?", en: "Which regimes and CSOSN does Corvo accept on the NF-e and NFC-e?" },
          a: {
            pt: "A NF-e e a NFC-e da Corvo valem para empresas do Simples Nacional e MEI, com CSOSN 102, 101, 400 ou 500. O CSOSN é o código que diz como o ICMS é tratado no item, e você o informa junto com o CFOP e o NCM, como o seu contador orienta. O MEI só pode usar CSOSN 102 ou 400 na NF-e e 102 na NFC-e: a Corvo avisa antes de enviar, porque a SEFAZ recusa os outros.",
            en: "Corvo's NF-e and NFC-e are for Simples Nacional and MEI companies, with CSOSN 102, 101, 400 or 500. The CSOSN is the code that says how ICMS is treated on the item, and you enter it together with the CFOP and the NCM, as your accountant advises. A MEI can only use CSOSN 102 or 400 on the NF-e and 102 on the NFC-e: Corvo warns before sending, because the SEFAZ refuses the others.",
          },
          link: { path: "/docs/nfe", label: { pt: "Ver a documentação da NF-e", en: "See the NF-e documentation" } },
        },
        {
          id: "imposto-aproximado",
          q: { pt: "A Corvo calcula o valor aproximado dos tributos na nota de produto?", en: "Does Corvo calculate the approximate tax value on goods invoices?" },
          a: {
            pt: "Sim, a Corvo calcula o valor aproximado dos tributos (Lei 12.741/2012) com a tabela IBPT do estado do emitente e preenche o vTotTrib de cada item e do total, além da frase \"Val Aprox Tributos\" no DANFE e no DANFCE. Ela também calcula o crédito do Simples no CSOSN 101. Se a tabela ou o NCM não for encontrado, a Corvo avisa e deixa o valor de fora; um valor enviado por você vale mais que o calculado.",
            en: "Yes, Corvo calculates the approximate tax value (Law 12.741/2012) with the IBPT table of the issuer's state and fills vTotTrib for each item and for the total, plus the \"Val Aprox Tributos\" line on the DANFE and the DANFCE. It also calculates the Simples credit on CSOSN 101. If the table or the NCM is not found, Corvo warns and leaves the value out; a value you send wins over the calculated one.",
          },
        },
        {
          id: "marketplace-intermediador",
          q: { pt: "A NF-e da Corvo aceita venda feita em marketplace (intermediador)?", en: "Does Corvo's NF-e support sales made on a marketplace (intermediary)?" },
          a: {
            pt: "Sim, a NF-e da Corvo aceita venda por plataforma de terceiros: você informa o intermediador (o CNPJ da plataforma e o seu identificador de vendedor lá) no campo intermediary, e a nota sai com o indicador de intermediador e os dados da plataforma. A Corvo valida esses dados antes de enviar.",
            en: "Yes, Corvo's NF-e supports sales made through a third-party platform: you enter the intermediary (the platform's CNPJ and your seller identifier there) in the intermediary field, and the invoice goes out with the intermediary indicator and the platform's data. Corvo validates these data before sending.",
          },
        },
      ],
    },
    {
      id: "ia-mcp",
      title: { pt: "IA e MCP", en: "AI and MCP" },
      items: [
        {
          id: "emitir-com-ia",
          q: { pt: "Dá para emitir nota fiscal conversando com uma IA pela Corvo?", en: "Can I issue invoices by chatting with an AI through Corvo?" },
          a: {
            pt: "Sim, a Corvo tem um servidor MCP (Model Context Protocol, o padrão que conecta IAs a ferramentas) para emitir nota numa conversa. Você adiciona https://api.corvo.tech/mcp ao Claude Code, Claude Desktop, Cursor, VS Code, Codex ou Windsurf, aprova o acesso no navegador e pede a nota em português.",
            en: "Yes, Corvo has an MCP server (Model Context Protocol, the standard that connects AIs to tools) to issue invoices in a chat. You add https://api.corvo.tech/mcp to Claude Code, Claude Desktop, Cursor, VS Code, Codex or Windsurf, approve the access in the browser and ask for the invoice in plain language.",
          },
          link: { path: "/ai", label: { pt: "Ver nota fiscal com IA", en: "See invoices with AI" } },
        },
        {
          id: "chatgpt-claude",
          q: { pt: "A Corvo funciona com o Claude e com o ChatGPT?", en: "Does Corvo work with Claude and ChatGPT?" },
          a: {
            pt: "Sim, a Corvo funciona com o Claude (Claude Code e Claude Desktop) e com o ChatGPT pelo MCP, e também com Cursor, VS Code, Codex e Windsurf.",
            en: "Yes, Corvo works with Claude (Claude Code and Claude Desktop) and with ChatGPT through MCP, and also with Cursor, VS Code, Codex and Windsurf.",
          },
          link: { path: "/docs/mcp", label: { pt: "Ver a documentação do MCP", en: "See the MCP documentation" } },
        },
        {
          id: "previa-e-confirmacao",
          q: { pt: "A IA pode emitir ou cancelar uma nota na Corvo sem a minha confirmação?", en: "Can the AI issue or cancel an invoice on Corvo without my confirmation?" },
          a: {
            pt: "Nas ações grandes, não: na Corvo, lote, cancelamento, substituição, inutilização, troca de certificado, exclusão de cliente e compra de créditos mostram uma prévia e só seguem depois da sua confirmação. A emissão de uma única nota sai quando o assistente chama a ferramenta, então peça para ele mostrar os dados antes, ou conecte no ambiente de teste, onde a nota não tem valor fiscal.",
            en: "On the big actions, no: on Corvo, batches, cancellation, substitution, number voiding, certificate replacement, customer deletion and credit purchases show a preview and only go ahead after your confirmation. Issuing a single invoice goes out as soon as the assistant calls the tool, so ask it to show you the data first, or connect to the test environment, where invoices have no fiscal value.",
          },
        },
        {
          id: "seguranca-da-ia",
          q: { pt: "É seguro dar à IA acesso à minha conta na Corvo?", en: "Is it safe to give an AI access to my Corvo account?" },
          a: {
            pt: "A conexão da Corvo usa login e aprovação no navegador, sem copiar chave de API. Você escolhe o workspace, o ambiente (teste ou produção) e as permissões: enviar certificado e gerar cobrança são permissões opcionais, desmarcadas por padrão. A senha do certificado fica no cofre do agente, e o pagamento de créditos é sempre feito por você, no Pix ou no cartão.",
            en: "Corvo's connection uses a browser login and approval, with no API key to copy. You choose the workspace, the environment (test or production) and the permissions: uploading a certificate and creating a charge are optional permissions, unchecked by default. The certificate password stays in the agent's vault, and paying for credits is always done by you, by Pix or card.",
          },
        },
        {
          id: "llms-txt",
          q: { pt: "Como faço a minha IA de código integrar a Corvo?", en: "How do I get my coding AI to integrate Corvo?" },
          a: {
            pt: "A Corvo publica a documentação inteira em texto para IAs: o índice em /pt/llms.txt e o arquivo completo em /pt/llms-full.txt (em inglês, /llms.txt e /llms-full.txt). Entregue o endereço ao seu agente de código e peça para usar o ambiente de teste e uma chave guardada em variável de ambiente.",
            en: "Corvo publishes its whole documentation as text for AIs: the index at /llms.txt and the full file at /llms-full.txt (in Portuguese, /pt/llms.txt and /pt/llms-full.txt). Give the address to your coding agent and ask it to use the test environment and a key kept in an environment variable.",
          },
          link: { path: "/docs/llms", label: { pt: "Ver como integrar com IA", en: "See how to integrate with AI" } },
        },
      ],
    },
    {
      id: "api",
      title: { pt: "Integrações e API", en: "Integrations and API" },
      items: [
        {
          id: "api-rest",
          q: { pt: "Como é a API REST da Corvo?", en: "What does Corvo's REST API look like?" },
          a: {
            pt: "A API da Corvo é REST: a URL base é https://api.corvo.tech/v1 e a autenticação é pelo header X-API-Key. O contrato OpenAPI está em corvo.tech/openapi.json. A emissão é assíncrona: POST /v1/invoices responde 202 e o resultado chega por consulta ou por webhook; envie o header Idempotency-Key para repetir a chamada sem emitir a nota duas vezes.",
            en: "Corvo's API is REST: the base URL is https://api.corvo.tech/v1 and authentication uses the X-API-Key header. The OpenAPI contract is at corvo.tech/openapi.json. Issuing is asynchronous: POST /v1/invoices answers 202 and the result arrives by polling or by webhook; send the Idempotency-Key header to repeat a call without issuing the invoice twice.",
          },
          link: { path: "/docs", label: { pt: "Ver a documentação da API", en: "See the API documentation" } },
        },
        {
          id: "sdks",
          q: { pt: "A Corvo tem SDK para a minha linguagem?", en: "Does Corvo have an SDK for my language?" },
          a: {
            pt: `Sim, a Corvo tem SDKs oficiais para ${sdkNames.length} linguagens: ${listOf("pt", sdkNames)}. Todos têm as mesmas operações da API, erros tipados e verificação de assinatura de webhook, e leem a chave da variável CORVO_API_KEY.`,
            en: `Yes, Corvo has official SDKs for ${sdkNames.length} languages: ${listOf("en", sdkNames)}. All of them have the same operations as the API, typed errors and webhook signature verification, and read the key from the CORVO_API_KEY variable.`,
          },
          link: { path: "/docs/sdks", label: { pt: "Ver os SDKs", en: "See the SDKs" } },
        },
        {
          id: "webhooks",
          q: { pt: "A Corvo avisa o meu sistema quando a nota muda de status?", en: "Does Corvo notify my system when an invoice changes status?" },
          a: {
            pt: "Sim, a Corvo avisa por webhook a cada mudança da nota: autorizada, rejeitada, cancelada, documentos prontos, e-mail enviado e outras. Cada aviso é um POST JSON com o header X-Corvo-Signature (HMAC-SHA256), e o seu servidor deve responder 2xx em até 10 segundos. As entregas ficam listadas e podem ser reenviadas.",
            en: "Yes, Corvo notifies you by webhook on every invoice change: authorized, rejected, cancelled, documents ready, email sent and others. Each notice is a JSON POST with the X-Corvo-Signature header (HMAC-SHA256), and your server must answer 2xx within 10 seconds. Deliveries are listed and can be retried.",
          },
          link: { path: "/docs/receiving-webhooks", label: { pt: "Ver como receber webhooks", en: "See how to receive webhooks" } },
        },
      ],
    },
    {
      id: "reforma-tributaria",
      title: { pt: "Reforma tributária e 2027", en: "Tax reform and 2027" },
      items: [
        {
          id: "ibs-cbs",
          q: { pt: "A Corvo calcula IBS e CBS, os novos tributos da reforma tributária?", en: "Does Corvo calculate IBS and CBS, the new taxes of the tax reform?" },
          a: {
            pt: "Sim, a Corvo calcula ISS, retenções e IBS/CBS quando se aplicam, antes de emitir. A chamada POST /v1/invoices/calculate mostra os valores sem criar a nota e sem gastar crédito, e o cálculo depende do perfil fiscal da empresa e da classificação do serviço.",
            en: "Yes, Corvo calculates ISS, withholdings and IBS/CBS when they apply, before issuing. The POST /v1/invoices/calculate call shows the amounts without creating the invoice and without using a credit, and the calculation depends on the company's fiscal profile and the classification of the service.",
          },
          link: { path: "/docs/invoices", label: { pt: "Ver a documentação de notas", en: "See the invoices documentation" } },
        },
        {
          id: "ibs-cbs-mei-simples",
          q: { pt: "Como a Corvo trata IBS e CBS para MEI e Simples Nacional?", en: "How does Corvo handle IBS and CBS for MEI and Simples Nacional?" },
          a: {
            pt: "Na fase de teste de 2026, a Corvo não destaca IBS/CBS na nota do MEI. Para o Simples Nacional, a Corvo já tem a regra da opção pelo regime regular de IBS/CBS a partir de 1º de janeiro de 2027, e guarda essa opção no perfil fiscal da empresa, com a data de início; o ISS segue no DAS.",
            en: "In the 2026 test phase, Corvo does not highlight IBS/CBS on a MEI's invoice. For Simples Nacional, Corvo already has the rule for opting into the regular IBS/CBS regime from January 1, 2027, and keeps that option in the company's fiscal profile, with its start date; ISS stays in the DAS.",
          },
        },
        {
          id: "pronta-para-2027",
          q: { pt: "A Corvo já está pronta para a reforma tributária de 2027?", en: "Is Corvo already ready for the 2027 tax reform?" },
          a: {
            pt: "Em parte: a Corvo já calcula IBS/CBS e tem as datas da reforma nas suas regras fiscais, mas os valores dependem da Calculadora RTC oficial do governo, que ainda não tem todas as alíquotas de 2027. Quando uma nota exige IBS/CBS e o cálculo não está disponível, o padrão da Corvo é recusar a emissão em vez de emitir errado. A Corvo também troca sozinha para o novo leiaute da DPS (NT 009) em 1º de janeiro de 2027.",
            en: "Partly: Corvo already calculates IBS/CBS and has the reform dates in its fiscal rules, but the amounts depend on the government's official RTC Calculator, which does not yet have all the 2027 rates. When an invoice requires IBS/CBS and the calculation is not available, Corvo's default is to refuse the issuing instead of issuing it wrong. Corvo also switches by itself to the new DPS layout (NT 009) on January 1, 2027.",
          },
        },
      ],
    },
    {
      id: "comparacao",
      title: { pt: "Comparação", en: "Comparison" },
      items: [
        {
          id: "corvo-vs-portal-do-governo",
          q: { pt: "Qual a diferença entre a Corvo e o emissor do governo?", en: "What is the difference between Corvo and the government's issuer?" },
          a: {
            pt: "A Corvo não é um órgão do governo: ela emite pelo mesmo ambiente nacional do Emissor Nacional, mas por API, painel, planilha, agenda, integração com plataformas de pagamento ou assistente de IA, em vez de um formulário a cada nota. O emissor do governo é gratuito, e o MEI entra com a conta gov.br prata ou ouro e não precisa de certificado; na Corvo a empresa precisa do certificado A1. O portal serve a quem emite poucas notas por mês; a Corvo, a quem emite todo mês, para vários clientes ou para mais de uma empresa.",
            en: "Corvo is not a government body: it issues through the same national environment as the Emissor Nacional, but by API, dashboard, spreadsheet, schedule, payment-platform integration or AI assistant, instead of a form for each invoice. The government's issuer is free, and a MEI signs in with a silver or gold gov.br account and needs no certificate; on Corvo the company needs the A1 certificate. The portal suits those who issue a few invoices a month; Corvo suits those who issue every month, for several clients or for more than one company.",
          },
        },
      ],
    },
  ];
}

/** The FAQ sections in one language, each answer with its link resolved to an absolute URL. */
export function siteFaqSections(locale: SeoLocale, live = nfeProductionEnabled(), municipalities: MunicipalityFacts = fileMunicipalities): SiteFaqSection[] {
  return rawSections(live, municipalities).map((section) => ({
    id: section.id,
    title: section.title[locale],
    items: section.items.map((item) => ({
      id: item.id,
      question: item.q[locale],
      answer: item.a[locale],
      ...(item.link ? { link: { label: item.link.label[locale], url: item.link.url ?? pageUrl(locale, item.link.path ?? "") } } : {}),
    })),
  }));
}

export const siteFaqItems = (locale: SeoLocale, live = nfeProductionEnabled(), municipalities?: MunicipalityFacts): SiteFaqItem[] => siteFaqSections(locale, live, municipalities).flatMap((section) => section.items);

/** Absolute URL of one question: the page plus its anchor. */
export const faqItemUrl = (locale: SeoLocale, id: string) => `${pageUrl(locale, FAQ_PATH)}#${id}`;

/** schema.org FAQPage with every question and answer on the page; each answer points at its own anchor. */
export function siteFaqJsonLd(locale: SeoLocale, live = nfeProductionEnabled(), municipalities?: MunicipalityFacts): Record<string, unknown> {
  const url = pageUrl(locale, FAQ_PATH);
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "@id": `${url}#faq`,
    url,
    name: locale === "pt" ? "Perguntas frequentes sobre a Corvo" : "Frequently asked questions about Corvo",
    inLanguage: locale === "pt" ? "pt-BR" : "en",
    isPartOf: { "@id": `${SITE_URL}/#website` },
    publisher: { "@id": `${SITE_URL}/#organization` },
    mainEntity: siteFaqItems(locale, live, municipalities).map((item) => ({
      "@type": "Question",
      "@id": faqItemUrl(locale, item.id),
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer, url: faqItemUrl(locale, item.id) },
    })),
  };
}

/** The whole FAQ as markdown, grouped by section, for llms.txt and llms-full.txt. */
export function siteFaqMarkdown(locale: SeoLocale, live = nfeProductionEnabled(), municipalities?: MunicipalityFacts): string {
  return siteFaqSections(locale, live, municipalities)
    .map(
      (section) =>
        `### ${section.title}\n\n${section.items
          .map((item) => `#### ${item.question}\n\n${item.answer}${item.link ? ` [${item.link.label}](${item.link.url})` : ""}`)
          .join("\n\n")}`,
    )
    .join("\n\n");
}
