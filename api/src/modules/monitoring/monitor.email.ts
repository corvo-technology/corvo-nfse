import {
  escapeHtml,
  emailLayout,
  paragraph,
  type RenderedEmail,
} from '@/infra/external/email/email-templates';
import type { MonitorCode, MonitorConfig } from './monitor.types';

/** Path of the admin screen that lists open problems (created by the admin PR), under APP_URL. */
export const MONITOR_ADMIN_PATH = '/admin/saude';

export interface MonitorMessageInput {
  code: MonitorCode;
  targetKey: string;
  ids: string[];
  count: number;
  since: Date;
  extra?: Record<string, number | string>;
}

interface CodeCopy {
  summary(i: MonitorMessageInput, cfg: MonitorConfig): string;
  what: string;
  step: string;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const COPY: Record<MonitorCode, CodeCopy> = {
  pix_pago_nao_liberado: {
    summary: (i, cfg) =>
      `${plural(i.count, 'Pix pendente', 'Pix pendentes')} há mais de ${cfg.pixPendingMinutes} min`,
    what: 'Há cobranças Pix criadas que ainda não foram confirmadas. Pode ser só um cliente que não pagou, ou um pagamento feito cujo aviso da Woovi não chegou e que por isso não liberou o plano ou as notas.',
    step: 'Veja cada cobrança na Woovi pelo id interno. Se estiver paga, libere o plano ou as notas do cliente; se não estiver, nada a fazer (ela expira sozinha).',
  },
  checkout_com_erro: {
    summary: (i) =>
      `${plural(i.count, 'falha', 'falhas')} ao abrir pagamento nas últimas horas`,
    what: 'Clientes tentaram pagar (plano ou notas avulsas) e a abertura do pagamento falhou, no nosso sistema ou no provedor (Stripe ou Woovi).',
    step: 'Veja o estado do provedor e os erros recentes da API. Se o provedor estiver normal, tente abrir um pagamento você mesmo para reproduzir.',
  },
  assinatura_inconsistente: {
    summary: (i) =>
      `${plural(i.count, 'assinatura ativa', 'assinaturas ativas')} com pagamento vencido`,
    what: 'Há assinatura marcada como ativa cuja data de pagamento já venceu, depois do prazo de tolerância. O plano pode estar liberado sem pagamento, ou a renovação paga não foi registrada.',
    step: 'Confira no provedor se a renovação foi paga. Se foi, registre o pagamento; se não foi, corrija a situação da assinatura.',
  },
  webhook_entrada_falhando: {
    summary: (i) =>
      `${plural(i.count, 'aviso recebido', 'avisos recebidos')} do provedor ${i.targetKey} com falha`,
    what: 'Avisos que o provedor nos mandou (por exemplo de pagamento) falharam ao ser processados ou foram para revisão manual. O que dependia deles pode não ter sido feito.',
    step: 'Abra os avisos pelo id interno, leia o último erro e reprocesse ou resolva à mão. Confira se o segredo do webhook do provedor continua correto.',
  },
  integracao_precisa_atencao: {
    summary: (i) =>
      `${plural(i.count, 'venda de integração', 'vendas de integração')} precisando de atenção`,
    what: 'Vendas que chegaram por uma integração (Woovi, Hotmart, Kiwify e outras) não puderam virar nota sozinhas e esperam uma pessoa.',
    step: 'Veja o workspace pelo id, abra a integração e resolva a venda (dado faltando, nota recusada ou regra que não cobre o caso).',
  },
  nota_travada: {
    summary: (i, cfg) =>
      `${plural(i.count, 'nota parada', 'notas paradas')} em revisão ou nova tentativa há mais de ${cfg.stuckInvoiceMinutes} min`,
    what: 'Há notas em revisão manual, aguardando reconciliação ou em nova tentativa por mais tempo que o normal. O cliente está esperando a emissão.',
    step: 'Abra as notas pelo id, veja o último erro e use "tentar de novo" ou descarte. Se forem muitas, verifique se o portal do governo está no ar.',
  },
  rejeicao_subindo: {
    summary: (i) =>
      `${i.extra?.percent ?? '?'}% das notas da última hora foram rejeitadas (${i.count} de ${i.extra?.total ?? '?'})`,
    what: 'A taxa de notas rejeitadas na última hora passou do limite. Pode ser mudança no portal, certificado com problema ou erro nosso na montagem da nota.',
    step: 'Veja o motivo das rejeições nas notas listadas. Se o motivo for o mesmo em todas, é problema nosso ou do portal; se for de um só workspace, fale com o cliente.',
  },
  fila_emissao_parada: {
    summary: (i, cfg) =>
      `${plural(i.count, 'nota', 'notas')} na fila há mais de ${cfg.queueStaleMinutes} min sem ser enviada`,
    what: 'Notas estão na fila de emissão há mais tempo que o normal. Isso costuma indicar o worker parado ou o Redis com problema.',
    step: 'Confira se o worker está rodando e saudável, e o estado do Redis. Depois que voltar, as notas seguem sozinhas.',
  },
  certificado_vencendo: {
    summary: (i, cfg) =>
      `${plural(i.count, 'certificado', 'certificados')} vencendo em até ${cfg.certExpiryDays} dias`,
    what: 'Certificados digitais em uso estão vencidos ou perto de vencer. Quando vencem, o workspace deixa de emitir notas.',
    step: 'Avise o cliente (dono do workspace) para enviar um certificado novo antes do vencimento.',
  },
  lista_municipios_desatualizada: {
    summary: () => 'lista de municípios sem atualizar há mais de 3 dias',
    what: 'O job diário que lê o painel de adesões da Receita não salva uma lista nova há mais de 3 dias. O site continua mostrando a última lista boa ou o arquivo do repositório.',
    step: 'Veja nos logs do worker o motivo (nfse_municipalities_refresh_failed). Se o painel mudou de formato, corrija a leitura; enquanto isso, a lista pode ser atualizada pelo script do site.',
  },
  uso_justo_ultrapassado: {
    summary: (i, cfg) =>
      `conta em plano ilimitado passou de ${cfg.fairUseNotes} notas no período (${i.count})`,
    what: 'Uma conta que paga um plano ilimitado passou do limite de uso justo, somando todos os tipos de nota e todos os workspaces dela. Nada foi bloqueado e o cliente não foi avisado.',
    step: 'Veja se o volume é do negócio do cliente e dos clientes que ele atende. Se estiver muito acima do normal, entre em contato antes de qualquer mudança.',
  },
};

export function monitorSummary(
  input: MonitorMessageInput,
  cfg: MonitorConfig,
): string {
  return COPY[input.code].summary(input, cfg);
}

function dataOf(input: MonitorMessageInput, resolvedAt?: Date) {
  const data: Record<string, unknown> = {
    codigo: input.code,
    alvo: input.targetKey,
    ids: input.ids,
    contagem: input.count,
    desde: input.since.toISOString(),
  };
  if (resolvedAt) data.resolvido_em = resolvedAt.toISOString();
  return data;
}

const dataBlock = (data: unknown) => `---dados---\n${JSON.stringify(data)}`;

const when = (d: Date) =>
  d.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    dateStyle: 'short',
    timeStyle: 'short',
  }) + ' (horário de Brasília)';

function idsLine(input: MonitorMessageInput): string {
  const more = input.count - input.ids.length;
  return `${input.ids.join(', ')}${more > 0 ? ` e mais ${more}` : ''}`;
}

function build(subject: string, lines: string[], data: string): RenderedEmail {
  const blocks = [
    ...lines.map((line) => paragraph(line)),
    {
      html: `<pre style="margin:0;padding:12px;background:#f4f4f5;border-radius:8px;font-size:12px;white-space:pre-wrap;word-break:break-all;color:#3f3f46">${escapeHtml(data)}</pre>`,
      text: data,
    },
  ];
  return emailLayout(subject, blocks, { logo: false });
}

/** The e-mail of a new or still open problem. One e-mail per problem, never grouped. */
export function renderAlert(
  input: MonitorMessageInput,
  cfg: MonitorConfig,
): RenderedEmail {
  const copy = COPY[input.code];
  const subject = `[Corvo][alerta] ${input.code}: ${copy.summary(input, cfg)}`;
  return build(
    subject,
    [
      `O que aconteceu: ${copy.what}`,
      `Desde quando: ${when(input.since)}.`,
      `Quantos e quais: ${plural(input.count, 'ocorrência', 'ocorrências')}. Alvo: ${input.targetKey}. Ids internos: ${idsLine(input)}.`,
      `Onde ver: ${cfg.appUrl}${MONITOR_ADMIN_PATH}`,
      `O que fazer: ${copy.step}`,
    ],
    dataBlock(dataOf(input)),
  );
}

/** The e-mail that tells a problem is gone. */
export function renderResolved(
  input: MonitorMessageInput,
  cfg: MonitorConfig,
  resolvedAt: Date,
): RenderedEmail {
  const copy = COPY[input.code];
  const subject = `[Corvo][resolvido] ${input.code}: ${copy.summary(input, cfg)}`;
  return build(
    subject,
    [
      `O que aconteceu: o problema abaixo não aparece mais na última conferência (${when(resolvedAt)}). Nada a fazer.`,
      `Problema: ${copy.what}`,
      `Durou desde: ${when(input.since)}. Alvo: ${input.targetKey}.`,
      `Onde ver: ${cfg.appUrl}${MONITOR_ADMIN_PATH}`,
    ],
    dataBlock(dataOf(input, resolvedAt)),
  );
}

/** The daily e-mail with the problems that can wait: one short entry per problem. */
export function renderDigest(
  inputs: MonitorMessageInput[],
  cfg: MonitorConfig,
): RenderedEmail {
  const subject = `[Corvo][resumo] ${plural(inputs.length, 'problema novo', 'problemas novos')} para ver hoje`;
  return build(
    subject,
    [
      ...inputs.map((input) => {
        const copy = COPY[input.code];
        return `${input.code}: ${copy.summary(input, cfg)}. Alvo: ${input.targetKey}. Próximo passo: ${copy.step}`;
      }),
      `Onde ver: ${cfg.appUrl}${MONITOR_ADMIN_PATH}`,
    ],
    dataBlock(inputs.map((input) => dataOf(input))),
  );
}
