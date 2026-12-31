import data from "@/lib/docs/data/nfse-municipios.json";
import { summaryByState, type MunicipalityData } from "@/lib/nfse-municipalities";
import type { DocSection, DocsLocale } from "./types";

const fileData = data as unknown as MunicipalityData;

const COPY = {
  pt: {
    title: "Municípios no padrão nacional",
    description: "Lista oficial dos municípios brasileiros no ambiente nacional da NFS-e, com busca por nome, estado ou código IBGE.",
    intro: "A Corvo emite a NFS-e pelo ambiente nacional da Receita Federal, então importa saber como o município da sua empresa está no padrão nacional. A lista abaixo vem do painel oficial de adesões da Receita e já traz o código IBGE de 7 dígitos que a API pede em `municipalityCode`.",
    readTitle: "Como ler a situação",
    statusHead: ["Situação", "O que significa", "Municípios"],
    statusRows: [
      ["Emissor Nacional", "O município adotou o emissor nacional: a nota já nasce no padrão nacional."],
      ["Só ambiente nacional", "O município aderiu e compartilha as notas com o ambiente nacional, mas mantém o emissor dele. Para os contribuintes em geral, a emissão continua no sistema da prefeitura. MEI e Simples Nacional emitem pelo emissor nacional por regra federal (MEI desde 2023; ME e EPP a partir de 1º de novembro de 2026)."],
      ["Convênio não ativo", "O município ainda não terminou a configuração do convênio, ou programou a ativação para uma data futura."],
    ],
    warn: "Esta lista mostra a situação de cada município no padrão nacional. Ela não garante que cada nota seja aceita: quem decide é a Receita, ao receber a nota. A chamada à API é a mesma em qualquer município; o que muda é o que a Receita aceita para aquele município.",
    searchTitle: "Buscar município",
    stateTitle: "Por estado",
    stateHead: ["UF", "Municípios", "Emissor Nacional", "Só ambiente nacional", "Convênio não ativo"],
    sourceTitle: "Fonte e atualização",
    source: (date: string, url: string) => `Fonte: Receita Federal, Portal da NFS-e, painel Monitoramento da Adesão dos Municípios à NFS-e (posição de ${date}). O código IBGE vem da lista de municípios do IBGE. A Receita atualiza o painel conforme os municípios aderem, e esta página é atualizada a partir dele. Em caso de divergência, vale o painel oficial: ${url}`,
    labels: {
      searchLabel: "Buscar município",
      searchPlaceholder: "Nome, estado ou código IBGE (ex.: Campinas SP ou 3509502)",
      stateLabel: "Estado",
      allStates: "Todos os estados",
      status: { all: "Todos", emissor: "Emissor Nacional", ambiente: "Só ambiente nacional", inactive: "Convênio não ativo" },
      results: "{count} municípios",
      resultsOne: "1 município",
      empty: "Nenhum município encontrado. Confira o nome ou busque pelo código IBGE.",
      columns: { name: "Município", ibge: "Código IBGE", status: "Situação", since: "Desde" },
      showMore: "Mostrar mais {count}",
      loading: "Carregando a lista…",
      loadError: "Não foi possível carregar a lista. Recarregue a página.",
      source: "Posição de {date}. Fonte:",
      sourceLink: "Receita Federal",
      markdown: "A lista completa dos municípios, com busca, está na página da documentação. A tabela por estado abaixo resume a situação de cada estado.",
    },
  },
  en: {
    title: "Municipalities on the national standard",
    description: "Official list of Brazilian municipalities on the national NFS-e environment, searchable by name, state or IBGE code.",
    intro: "Corvo issues the NFS-e through the Receita Federal's national environment, so it matters how your company's municipality is on the national standard. The list below comes from the Receita's official adhesion panel and already carries the 7-digit IBGE code the API asks for in `municipalityCode`.",
    readTitle: "How to read the status",
    statusHead: ["Status", "What it means", "Municipalities"],
    statusRows: [
      ["Emissor Nacional", "The municipality adopted the national issuer: the invoice is born in the national standard."],
      ["National environment only", "The municipality joined and shares its invoices with the national environment, but keeps its own issuer. For taxpayers in general, issuing stays in the city hall's system. MEI and Simples Nacional issue through the national issuer by federal rule (MEI since 2023; ME and EPP from November 1, 2026)."],
      ["Agreement not active", "The municipality has not finished setting up the agreement yet, or has scheduled its activation for a future date."],
    ],
    warn: "This list shows each municipality's status on the national standard. It does not guarantee that every invoice is accepted: the Receita decides when it receives the invoice. The API call is the same in every municipality; what changes is what the Receita accepts for that municipality.",
    searchTitle: "Search a municipality",
    stateTitle: "By state",
    stateHead: ["State", "Municipalities", "Emissor Nacional", "National environment only", "Agreement not active"],
    sourceTitle: "Source and updates",
    source: (date: string, url: string) => `Source: Receita Federal, NFS-e Portal, panel Monitoramento da Adesão dos Municípios à NFS-e (as of ${date}). The IBGE code comes from the IBGE list of municipalities. The Receita updates the panel as municipalities join, and this page is updated from it. If they differ, the official panel prevails: ${url}`,
    labels: {
      searchLabel: "Search a municipality",
      searchPlaceholder: "Name, state or IBGE code (e.g. Campinas SP or 3509502)",
      stateLabel: "State",
      allStates: "All states",
      status: { all: "All", emissor: "Emissor Nacional", ambiente: "National environment only", inactive: "Agreement not active" },
      results: "{count} municipalities",
      resultsOne: "1 municipality",
      empty: "No municipality found. Check the name or search by IBGE code.",
      columns: { name: "Municipality", ibge: "IBGE code", status: "Status", since: "Since" },
      showMore: "Show {count} more",
      loading: "Loading the list…",
      loadError: "Could not load the list. Reload the page.",
      source: "As of {date}. Source:",
      sourceLink: "Receita Federal",
      markdown: "The full list of municipalities, with search, is on the documentation page. The table by state below summarizes each state.",
    },
  },
} as const;

const formatDate = (iso: string, locale: DocsLocale) =>
  new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));

/** The page "Municípios no padrão nacional": the explanation, the searchable list and the totals by state. */
export function municipalitiesPage(locale: DocsLocale, municipalities: MunicipalityData = fileData): DocSection {
  const copy = COPY[locale];
  const number = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US");
  const { counts, source } = municipalities;
  const totals = [counts.emissorNacional, counts.ambienteNacional, counts.naoAtivo];
  return {
    title: copy.title,
    description: copy.description,
    blocks: [
      { kind: "text", body: copy.intro },
      { kind: "heading", level: 2, body: copy.readTitle },
      { kind: "table", head: [...copy.statusHead], rows: copy.statusRows.map((row, i) => [...row, number.format(totals[i])]) },
      { kind: "callout", tone: "warn", body: copy.warn },
      { kind: "heading", level: 2, body: copy.searchTitle },
      {
        kind: "municipalities",
        locale,
        labels: {
          ...copy.labels,
          status: { ...copy.labels.status },
          columns: { ...copy.labels.columns },
          source: copy.labels.source.replace("{date}", formatDate(source.date, locale)),
        },
      },
      { kind: "heading", level: 2, body: copy.stateTitle },
      {
        kind: "table",
        head: [...copy.stateHead],
        rows: summaryByState(municipalities.rows).map((state) => [state.uf, ...[state.total, state.emissorNacional, state.ambienteNacional, state.naoAtivo].map((value) => number.format(value))]),
      },
      { kind: "heading", level: 2, body: copy.sourceTitle },
      { kind: "text", body: copy.source(formatDate(source.date, locale), source.url) },
    ],
  };
}
