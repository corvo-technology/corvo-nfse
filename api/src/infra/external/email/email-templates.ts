/**
 * Corvo's transactional emails, written as plain TypeScript.
 * One function per email; the layout and blocks below keep them all alike.
 */
import { DEFAULT_WORKSPACE_NAME } from '@/modules/auth/domain/workspace-name';
import { formatCnpj } from '@/shared/fiscal/cnpj';

/** E-mail de contato exibido nos e-mails; self-hosted pode trocar via SUPPORT_EMAIL. */
export const supportEmail = (): string =>
  process.env.SUPPORT_EMAIL?.trim() || 'contato@corvo.tech';

export type RenderedEmail = {
  subject: string;
  html: string;
  text: string;
  /** Full From header; when absent the provider's EMAIL_FROM is used. */
  from?: string;
  replyTo?: string;
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
};

/**
 * Nome exibido nos e-mails internos (código de acesso, convites, avisos).
 * Self-hosted troca via EMAIL_BRAND_NAME; ausente ou vazio, continua "Corvo".
 * Os e-mails de nota ao cliente usam o nome da empresa emitente.
 */
export const brandName = (): string =>
  process.env.EMAIL_BRAND_NAME?.trim() || 'Corvo';

const LOGO_URL = 'https://www.corvo.tech/icon-192.png';
const GREEN = '#2f7a55';
const FONT = "-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** A piece of an email: the html to show and the same thing as plain text. */
type Block = { html: string; text: string };

export const paragraph = (value: string): Block => ({
  html: `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#3f3f46">${escapeHtml(value)}</p>`,
  text: value,
});

export const heading = (value: string): Block => ({
  html: `<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:#18181b">${escapeHtml(value)}</h1>`,
  text: value,
});

export const note = (value: string): Block => ({
  html: `<p style="margin:16px 0 0;font-size:14px;line-height:1.6;color:#71717a">${escapeHtml(value)}</p>`,
  text: value,
});

export const code = (value: string): Block => ({
  html: `<p style="margin:0 0 16px;padding:16px;text-align:center;font-size:36px;font-weight:700;letter-spacing:0.3em;color:${GREEN};background:#eaf6ee;border:1px solid #c9e6d3;border-radius:12px;font-family:ui-monospace,Menlo,Consolas,monospace">${escapeHtml(value)}</p>`,
  text: value,
});

export const button = (url: string, label: string): Block => ({
  html: `<p style="margin:0 0 16px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#ffffff;background:${GREEN};border-radius:10px;text-decoration:none">${escapeHtml(label)}</a></p>`,
  text: `${label}: ${url}`,
});

/** Label/value lines, e.g. the details of an invoice. */
export const details = (rows: Array<[string, string]>): Block => ({
  html: `<table role="presentation" style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3f3f46">${rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:2px 16px 2px 0;color:#71717a;vertical-align:top">${escapeHtml(label)}</td><td style="padding:2px 0;word-break:break-all">${escapeHtml(value)}</td></tr>`,
    )
    .join('')}</table>`,
  text: rows.map(([label, value]) => `${label}: ${value}`).join('\n'),
});

/** The frame: grey background, logo and name on top, a white card with the content. */
export function emailLayout(
  subject: string,
  blocks: Block[],
  options: { logo?: boolean } = {},
): RenderedEmail {
  const { logo = true } = options;
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#fafafa;font-family:${FONT}">
<table role="presentation" width="100%" style="background:#fafafa"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px">
${
  logo
    ? `<tr><td style="padding:0 0 16px"><img src="${LOGO_URL}" width="32" height="32" alt="Corvo" style="vertical-align:middle;border-radius:8px"> <span style="vertical-align:middle;margin-left:8px;font-size:18px;font-weight:700;color:#18181b">${escapeHtml(brandName())}</span></td></tr>`
    : ''
}
<tr><td style="padding:28px;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px">${blocks.map((b) => b.html).join('')}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text: blocks.map((b) => b.text).join('\n\n') };
}

export function otpEmail(input: {
  code: string;
  expiresInMinutes: number;
  pixKeyMask?: string;
  deletion?: boolean;
}): RenderedEmail {
  if (input.deletion)
    return emailLayout(
      `Seu código para confirmar a exclusão no ${brandName()}`,
      [
        paragraph(
          'Digite este código para confirmar a exclusão / Enter this code to confirm the deletion:',
        ),
        code(input.code),
        note(
          `O código expira em ${input.expiresInMinutes} minutos. Se não foi você, não passe este código a ninguém e saia das outras sessões. / The code expires in ${input.expiresInMinutes} minutes. If this was not you, do not share it and sign out of your other sessions.`,
        ),
      ],
    );
  const pix = input.pixKeyMask;
  return emailLayout(
    pix
      ? `Seu código para confirmar a chave Pix no ${brandName()}`
      : `Seu código de acesso ao ${brandName()}`,
    [
      paragraph(
        pix
          ? `Digite este código para confirmar a chave Pix ${pix} no seu saque:`
          : `Digite este código para entrar no ${brandName()}:`,
      ),
      code(input.code),
      note(
        `O código expira em ${input.expiresInMinutes} minutos. Se não foi você, ignore este e-mail.`,
      ),
    ],
  );
}

export function welcomeEmail(input: {
  name?: string;
  dashboardUrl: string;
}): RenderedEmail {
  return emailLayout(`Sua conta no ${brandName()} está pronta`, [
    paragraph(
      input.name?.trim()
        ? `Olá, ${input.name.trim()}. Sua conta no ${brandName()} está pronta.`
        : `Olá. Sua conta no ${brandName()} está pronta.`,
    ),
    button(input.dashboardUrl, `Abrir o ${brandName()}`),
  ]);
}

export function creditsLowEmail(input: {
  planName: string;
  remaining: number;
  total: number;
  billingUrl: string;
  /** Days until the credits run out at the recent pace; left out when there is not enough history. */
  daysLeft?: number | null;
}): RenderedEmail {
  const blocks = [
    paragraph(
      `Restam ${input.remaining} de ${input.total} notas no plano ${input.planName}.`,
    ),
  ];
  if (input.daysLeft != null && input.daysLeft > 0)
    blocks.push(
      paragraph(
        `No ritmo atual, seus créditos acabam em ~${input.daysLeft} ${input.daysLeft === 1 ? 'dia' : 'dias'}.`,
      ),
    );
  blocks.push(button(input.billingUrl, 'Comprar créditos'));
  return emailLayout('Seus créditos estão acabando', blocks);
}

export function scheduleRetryEmail(input: {
  count: number;
  schedules: string;
  reason: string;
  billingUrl: string;
  schedulesUrl: string;
  /** Set when the cause is the certificate: the button then leads there instead of to billing. */
  certificateUrl?: string;
  /** Button text for `certificateUrl`; "Enviar novo certificado" when absent. */
  certificateLabel?: string;
}): RenderedEmail {
  return emailLayout('Notas agendadas não foram emitidas', [
    paragraph(
      `${input.count} ${input.count === 1 ? 'nota agendada não foi emitida' : 'notas agendadas não foram emitidas'}: ${input.reason}`,
    ),
    paragraph(input.schedules),
    input.certificateUrl
      ? button(
          input.certificateUrl,
          input.certificateLabel ?? 'Enviar novo certificado',
        )
      : button(input.billingUrl, 'Ver plano e créditos'),
  ]);
}

export function schedulePausedEmail(input: {
  companyName: string;
  amount: string;
  reason: string;
  schedulesUrl: string;
  certificateUrl?: string;
  certificateLabel?: string;
}): RenderedEmail {
  return emailLayout('Uma nota recorrente foi pausada', [
    paragraph(
      `A nota recorrente de ${input.amount} da empresa ${input.companyName} foi pausada: ${input.reason}`,
    ),
    input.certificateUrl
      ? button(
          input.certificateUrl,
          input.certificateLabel ?? 'Enviar novo certificado',
        )
      : button(input.schedulesUrl, 'Ver notas agendadas'),
  ]);
}

const LOWERCASE_WORDS = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

/** "PEDRO HENRIQUE DA SILVA" becomes "Pedro Henrique da Silva". Names already in mixed case stay as they are. */
export function toTitleCase(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean !== clean.toLocaleUpperCase('pt-BR')) return clean;
  return clean
    .toLocaleLowerCase('pt-BR')
    .split(' ')
    .map((word, i) =>
      i > 0 && LOWERCASE_WORDS.has(word)
        ? word
        : word.charAt(0).toLocaleUpperCase('pt-BR') + word.slice(1),
    )
    .join(' ');
}

/** One line of plain text: no line breaks or control characters, so nothing can end up in another header. */
function singleLine(value: string): string {
  return Array.from(value)
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

const DISPLAY_NAME_MAX = 64;

/** A company name that is safe to show as the sender name: one line, no quotes, brackets or backslashes, at most 64 characters. */
export function senderDisplayName(name: string | null | undefined): string {
  const clean = singleLine(name ?? '')
    .replace(/["<>\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DISPLAY_NAME_MAX)
    .trim();
  return clean || brandName();
}

const NEEDS_QUOTING = /[()<>[\]:;@,."]/;

/** `Greenflow <noreply@corvo.tech>`; the name is quoted (RFC 5322) only when it has special characters. */
export function formatFromHeader(
  displayName: string | null | undefined,
  address: string,
): string {
  const name = senderDisplayName(displayName);
  const shown = NEEDS_QUOTING.test(name) ? `"${name}"` : name;
  return `${shown} <${address}>`;
}

const SERVICE_MAX = 140;

function truncate(value: string, max: number): string {
  const clean = singleLine(value);
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export type InvoiceEmailRow = { label: string; value: string };

/**
 * The permanent addresses the invoice e-mails carry instead of attachments. The e-mails take `null`
 * instead when the links would only open on the issuer's own machine (a local install): the files
 * then go attached.
 */
export type DownloadLinksInput = { pdf: string; xml: string };

const ATTACHED_TEXT = 'O PDF e o XML da nota estão em anexo neste e-mail.';

/** "Baixar PDF" and "Baixar XML" buttons; each one downloads the file straight away. Without links, says the files are attached. */
function downloadButtonsHtml(
  links: DownloadLinksInput | null,
  color: string = GREEN,
): string {
  if (!links)
    return `<p style="margin:20px 0 0;font-size:14px;line-height:1.6;color:#3f3f46">${escapeHtml(ATTACHED_TEXT)}</p>`;
  const style = (primary: boolean) =>
    `display:inline-block;padding:12px 22px;margin:0 8px 8px 0;font-size:15px;font-weight:600;border-radius:10px;text-decoration:none;${primary ? `color:#ffffff;background:${color}` : `color:${color};background:#ffffff;border:1px solid ${color}`}`;
  return `<p style="margin:20px 0 0"><a href="${escapeHtml(links.pdf)}" style="${style(true)}">Baixar PDF</a><a href="${escapeHtml(links.xml)}" style="${style(false)}">Baixar XML</a></p>`;
}

function downloadLinksText(links: DownloadLinksInput | null): string {
  if (!links) return ATTACHED_TEXT;
  return [`Baixar PDF: ${links.pdf}`, `Baixar XML: ${links.xml}`].join('\n');
}

/** The same buttons as blocks, for the layout used by the NF-e and NFC-e e-mails. */
const downloadBlock = (links: DownloadLinksInput): Block => ({
  html: downloadButtonsHtml(links),
  text: downloadLinksText(links),
});

/** The e-mail that delivers an invoice to the taker. It looks like it comes from the issuing company, not from Corvo. */
function invoiceEmailLayout(input: {
  subject: string;
  greeting: string;
  headline: string;
  rows: InvoiceEmailRow[];
  service: { description: string; amount: string };
  links: DownloadLinksInput | null;
  footer: string;
}): RenderedEmail {
  const rowsHtml = input.rows
    .map(
      (r) =>
        `<tr><td style="padding:4px 16px 4px 0;font-size:14px;color:#6b7280;vertical-align:top;white-space:nowrap">${escapeHtml(r.label)}</td><td style="padding:4px 0;font-size:14px;color:#111827;text-align:right;vertical-align:top;word-break:break-word">${escapeHtml(r.value)}</td></tr>`,
    )
    .join('');
  const divider =
    '<div style="margin:16px 0;border-top:1px solid #ececec"></div>';
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(input.subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:${FONT}">
<table role="presentation" width="100%" style="background:#f5f5f5"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px">
<tr><td style="padding:28px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px">
<p style="margin:0 0 4px;font-size:16px;line-height:1.5;color:#111827">${escapeHtml(input.greeting)}</p>
<p style="margin:0;font-size:18px;font-weight:700;line-height:1.4;color:#111827">${escapeHtml(input.headline)}</p>
${divider}
<table role="presentation" width="100%" style="border-collapse:collapse">${rowsHtml}</table>
${divider}
<table role="presentation" width="100%" style="border-collapse:collapse"><tr><td style="padding:0 16px 0 0;font-size:14px;font-weight:700;color:#111827;vertical-align:top;word-break:break-word">${escapeHtml(input.service.description)}</td><td style="padding:0;font-size:14px;font-weight:700;color:#111827;text-align:right;vertical-align:top;white-space:nowrap">${escapeHtml(input.service.amount)}</td></tr></table>
${downloadButtonsHtml(input.links, '#111827')}
</td></tr>
<tr><td style="padding:16px 8px 0;font-size:12px;line-height:1.5;color:#9ca3af;text-align:center">${escapeHtml(input.footer)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    `${input.greeting}\n${input.headline}`,
    input.rows.map((r) => `${r.label}: ${r.value}`).join('\n'),
    `${input.service.description}: ${input.service.amount}`,
    downloadLinksText(input.links),
    input.footer,
  ].join('\n\n');
  return { subject: input.subject, html, text };
}

function invoiceFooter(company: string): string {
  return `Este e-mail foi enviado pelo sistema de emissão de nota fiscal Corvo. Em caso de dúvidas, fale direto com ${company}.`;
}

function invoiceGreeting(customerName: string | null | undefined): string {
  const name = toTitleCase(customerName ?? '');
  return name ? `Olá, ${name},` : 'Olá,';
}

export function nfseDocumentsReadyEmail(input: {
  companyName: string;
  customerName: string;
  amount: string;
  number: string;
  issueDate: string;
  description: string;
  /** Authorization protocol, shown only when we have one. */
  protocol?: string | null;
  /** Null when the files go attached instead (links that only open on the issuer's machine). */
  links: DownloadLinksInput | null;
  isTest: boolean;
}): RenderedEmail {
  const company = senderDisplayName(input.companyName);
  const rows: InvoiceEmailRow[] = [
    { label: 'Emitente', value: company },
    { label: 'Número', value: input.number },
    { label: 'Data de emissão', value: input.issueDate },
  ];
  const protocol = input.protocol?.trim();
  if (protocol)
    rows.push({ label: 'Protocolo de autorização', value: protocol });
  const subject = `${company} - Sua nota fiscal nº ${singleLine(input.number)}`;
  return invoiceEmailLayout({
    subject: input.isTest ? `[TESTE] ${subject}` : subject,
    greeting: invoiceGreeting(input.customerName),
    headline: 'Você recebeu uma nota fiscal',
    rows,
    service: {
      description: truncate(input.description, SERVICE_MAX),
      amount: input.amount,
    },
    links: input.links,
    footer: invoiceFooter(company),
  });
}

/** The NF-e (model 55) sent to the customer: same layout as the NFS-e one, with the key and series. */
export function nfeAuthorizedEmail(input: {
  companyName: string;
  customerName: string;
  amount: string;
  number: string;
  series: string;
  issueDate: string;
  accessKey: string;
  /** Null when the files go attached instead (links that only open on the issuer's machine). */
  links: DownloadLinksInput | null;
  isTest: boolean;
}): RenderedEmail {
  const subject = `Sua nota fiscal eletrônica nº ${singleLine(input.number)} - ${singleLine(input.companyName)}`;
  const email = emailLayout(
    subject,
    [
      heading('Sua nota fiscal eletrônica está disponível'),
      paragraph(
        `Olá, ${input.customerName}! A empresa ${input.companyName} emitiu uma NF-e para você.`,
      ),
      details([
        ['Valor da nota', input.amount],
        ['Número', input.number],
        ['Série', input.series],
        ['Data de emissão', input.issueDate],
        ['Chave de acesso', input.accessKey],
      ]),
      paragraph(
        `${input.links ? 'Baixe o DANFE em PDF e o XML da nota pelos botões abaixo.' : 'O DANFE em PDF e o XML da nota estão em anexo neste e-mail.'} Guarde o XML: ele é o documento fiscal. Este e-mail é apenas informativo, você não precisa fazer nada.`,
      ),
      ...(input.links ? [downloadBlock(input.links)] : []),
      ...(input.isTest
        ? [
            note(
              'Nota emitida em ambiente de teste (homologação): não tem valor fiscal.',
            ),
          ]
        : []),
      note(
        `Enviado automaticamente em nome de ${input.companyName}. Não responda este e-mail; em caso de dúvidas, entre em contato diretamente com o emissor da nota.`,
      ),
    ],
    { logo: false },
  );
  return input.isTest ? { ...email, subject: `[TESTE] ${subject}` } : email;
}

/** The e-mail of an authorized NFC-e to the consumer who gave an address: links to the cupom (DANFCE) and the XML. */
export function nfceAuthorizedEmail(input: {
  companyName: string;
  customerName: string;
  amount: string;
  number: string;
  series: string;
  issueDate: string;
  accessKey: string;
  /** Null when the files go attached instead (links that only open on the issuer's machine). */
  links: DownloadLinksInput | null;
  isTest: boolean;
}): RenderedEmail {
  const subject = `Sua NFC-e nº ${singleLine(input.number)} - ${singleLine(input.companyName)}`;
  const email = emailLayout(
    subject,
    [
      heading('Sua NFC-e está disponível'),
      paragraph(
        `${input.customerName ? `Olá, ${input.customerName}!` : 'Olá!'} A empresa ${input.companyName} emitiu uma NFC-e (nota fiscal de consumidor) para você.`,
      ),
      details([
        ['Valor da nota', input.amount],
        ['Número', input.number],
        ['Série', input.series],
        ['Data de emissão', input.issueDate],
        ['Chave de acesso', input.accessKey],
      ]),
      paragraph(
        `${input.links ? 'Baixe o cupom (DANFCE) em PDF e o XML da nota pelos botões abaixo.' : 'O cupom (DANFCE) em PDF e o XML da nota estão em anexo neste e-mail.'} Guarde o XML: ele é o documento fiscal. Este e-mail é apenas informativo, você não precisa fazer nada.`,
      ),
      ...(input.links ? [downloadBlock(input.links)] : []),
      ...(input.isTest
        ? [
            note(
              'Nota emitida em ambiente de teste (homologação): não tem valor fiscal.',
            ),
          ]
        : []),
      note(
        `Enviado automaticamente em nome de ${input.companyName}. Não responda este e-mail; em caso de dúvidas, entre em contato diretamente com o emissor da nota.`,
      ),
    ],
    { logo: false },
  );
  return input.isTest ? { ...email, subject: `[TESTE] ${subject}` } : email;
}

export function creditsAddedEmail(input: {
  units: number;
  billingUrl: string;
}): RenderedEmail {
  return emailLayout('Créditos adicionados', [
    paragraph(
      `${input.units} ${input.units === 1 ? 'nota foi adicionada' : 'notas foram adicionadas'} à sua conta.`,
    ),
    button(input.billingUrl, 'Ver créditos'),
  ]);
}

const brl = (cents: number): string =>
  `R$ ${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

const brDate = (date: Date): string =>
  new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);

/** A paid plan just started (or changed), told in a few calm sentences. */
export function planActivatedEmail(input: {
  planName: string;
  monthlyAllowance: number;
  /** Null when the plan has no limit of companies. */
  maxActiveCompanies: number | null;
  /** Price of a note beyond the plan, in cents. Zero or null: not mentioned. */
  extraNoteCents: number | null;
  cycle: 'monthly' | 'annual';
  /** Null when the payment provider did not tell the amount. */
  amountCents: number | null;
  renewsAt: Date;
  method: 'pix' | 'pix-automatico' | 'card';
  billingUrl: string;
}): RenderedEmail {
  const name = input.planName;
  const limits = [
    `No ${name} você tem ${input.monthlyAllowance} ${input.monthlyAllowance === 1 ? 'nota' : 'notas'} por mês e ${
      input.maxActiveCompanies === null
        ? 'pode cadastrar quantas empresas precisar'
        : `pode ter até ${input.maxActiveCompanies} ${input.maxActiveCompanies === 1 ? 'empresa ativa' : 'empresas ativas'}`
    }.`,
  ];
  if (input.extraNoteCents)
    limits.push(
      `Se passar das ${input.monthlyAllowance}, cada nota a mais sai por ${brl(input.extraNoteCents)}.`,
    );
  const date = brDate(input.renewsAt);
  // Pix Automático and a monthly card subscription charge by themselves; a single Pix or a prepaid
  // annual card payment does not, and promising it would be wrong.
  const automatic =
    input.method === 'pix-automatico' ||
    (input.method === 'card' && input.cycle === 'monthly');
  const where = input.method === 'card' ? 'no cartão' : 'no Pix Automático';
  let renewal: string;
  if (!automatic)
    renewal = `O plano vale até ${date}. Para renovar, é só pagar de novo pela página do plano.`;
  else if (input.amountCents === null)
    renewal = `A próxima renovação é em ${date}. Você não precisa fazer nada, ela acontece sozinha.`;
  else
    renewal = `${input.cycle === 'annual' ? 'A renovação anual' : 'A próxima cobrança'}, de ${brl(input.amountCents)}, cai em ${date} ${where}. Você não precisa fazer nada, ela acontece sozinha.`;
  return emailLayout(`Seu plano ${name} já está ativo`, [
    paragraph('Oi,'),
    paragraph(
      `Recebemos seu pagamento e o plano ${name} já está ativo na sua conta. Pode seguir emitindo normalmente.`,
    ),
    paragraph(limits.join(' ')),
    paragraph(renewal),
    button(input.billingUrl, 'Ver meu plano'),
    paragraph(`Equipe ${brandName()}`),
  ]);
}

export function invoiceRejectedEmail(input: {
  reason: string;
  invoiceUrl: string;
}): RenderedEmail {
  return emailLayout('Uma nota foi rejeitada', [
    paragraph(
      `Uma nota fiscal foi rejeitada e precisa de revisão. Motivo: ${input.reason}`,
    ),
    button(input.invoiceUrl, 'Revisar nota'),
    note(
      'Se outras notas forem rejeitadas na próxima hora, não enviaremos novos avisos: veja todas no painel.',
    ),
  ]);
}

/** Rejected note, with the reason in plain words and a way back to fix it. */
export function invoiceRejectedHelpEmail(input: {
  reason: string;
  invoiceUrl: string;
}): RenderedEmail {
  return emailLayout('Uma nota foi rejeitada', [
    paragraph('Uma nota fiscal foi rejeitada pelo governo e não foi emitida.'),
    paragraph(`O que aconteceu: ${input.reason}`),
    button(input.invoiceUrl, 'Corrigir e emitir de novo'),
    note(
      'Se outras notas forem rejeitadas na próxima hora, não enviaremos novos avisos: veja todas no painel.',
    ),
  ]);
}

/** Sent once per workspace, when the first live invoice is authorized. */
export function firstInvoiceEmail(input: {
  customerEmailed: boolean;
  integrationsUrl: string;
}): RenderedEmail {
  return emailLayout('Sua primeira nota fiscal saiu', [
    paragraph(
      `Parabéns: sua primeira nota fiscal pelo ${brandName()} foi autorizada.`,
    ),
    paragraph(
      input.customerEmailed
        ? 'Ela já foi enviada por e-mail ao seu cliente.'
        : 'Você pode baixar o PDF e o XML na página da nota.',
    ),
    paragraph(
      'Para dar menos trabalho nas próximas, conecte a sua cobrança, agende as notas que se repetem ou cadastre o seu contador.',
    ),
    button(input.integrationsUrl, 'Conectar minha cobrança'),
  ]);
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** First day of the month: what was issued in the month that ended. */
export function monthlySummaryEmail(input: {
  monthLabel: string;
  count: number;
  total: string;
  topCustomers: string[];
  rejected: number;
  /** Null leaves the sentence out. */
  creditsRemaining: number | null;
  hasAccountant: boolean;
  accountantUrl: string;
}): RenderedEmail {
  const blocks = [
    paragraph(
      `Em ${input.monthLabel} você emitiu ${plural(input.count, 'nota', 'notas')}, somando ${input.total}.`,
    ),
  ];
  if (input.topCustomers.length > 0)
    blocks.push(
      paragraph(
        `${input.topCustomers.length === 1 ? 'Cliente' : 'Clientes'} de maior valor: ${input.topCustomers.join(', ')}.`,
      ),
    );
  if (input.rejected > 0)
    blocks.push(
      paragraph(
        `${plural(input.rejected, 'nota foi rejeitada', 'notas foram rejeitadas')} pelo governo e não ${input.rejected === 1 ? 'foi emitida' : 'foram emitidas'}.`,
      ),
    );
  if (input.creditsRemaining !== null)
    blocks.push(
      paragraph(
        `Ainda restam ${plural(input.creditsRemaining, 'nota', 'notas')} na sua conta.`,
      ),
    );
  blocks.push(
    button(
      input.accountantUrl,
      input.hasAccountant ? 'Enviar ao contador' : 'Cadastrar contador',
    ),
  );
  return emailLayout(
    `Resumo de ${input.monthLabel}: ${plural(input.count, 'nota emitida', 'notas emitidas')}`,
    blocks,
  );
}

/** One reminder, a day after a checkout was started and not paid. */
export function paymentPendingEmail(input: {
  what: string;
  billingUrl: string;
}): RenderedEmail {
  return emailLayout('Seu pagamento ficou pendente', [
    paragraph(
      `Você começou a comprar ${input.what}, mas o pagamento não foi concluído. Nada foi cobrado.`,
    ),
    button(input.billingUrl, 'Tentar de novo'),
    note(
      'Se desistiu, é só ignorar este e-mail. Não enviaremos outro lembrete desta compra.',
    ),
  ]);
}

/** A sale from a payment platform that could not become an invoice. Reason and next step in plain words. */
export function integrationSaleNeedsAttentionEmail(input: {
  platform: string;
  amount: string;
  date: string;
  buyerName: string | null;
  reasonTitle: string;
  reasonAction: string;
  saleUrl: string;
  pendingCount: number;
}): RenderedEmail {
  const rows: Array<[string, string]> = [
    ['Plataforma', input.platform],
    ['Valor', input.amount],
    ['Data', input.date],
  ];
  if (input.buyerName) rows.push(['Cliente', input.buyerName]);
  return emailLayout('Uma venda está esperando você para virar nota', [
    paragraph(
      `Recebemos uma venda de ${input.platform}, mas ainda não conseguimos emitir a nota fiscal dela.`,
    ),
    details(rows),
    paragraph(`O que aconteceu: ${input.reasonTitle}`),
    paragraph(`O que fazer: ${input.reasonAction}`),
    button(input.saleUrl, 'Resolver esta venda'),
    ...(input.pendingCount > 1
      ? [
          note(
            `Você tem ${input.pendingCount} vendas esperando. Veja todas no painel.`,
          ),
        ]
      : []),
  ]);
}

/** One e-mail a day when many sales wait, instead of one per sale. */
export function integrationSalesDigestEmail(input: {
  count: number;
  listUrl: string;
}): RenderedEmail {
  return emailLayout('Vendas esperando você para virar nota', [
    paragraph(
      `Você tem ${input.count} ${input.count === 1 ? 'venda' : 'vendas'} das integrações que ainda não viraram nota fiscal.`,
    ),
    paragraph('Abra cada uma, complete os dados e emita a nota.'),
    button(input.listUrl, 'Ver vendas pendentes'),
    note(
      'Para não lotar sua caixa de entrada, enviamos no máximo 1 resumo por dia.',
    ),
  ]);
}

export function apiKeyCreatedEmail(input: {
  name: string;
  keysUrl: string;
}): RenderedEmail {
  return emailLayout('Nova chave de API criada', [
    paragraph(
      `Uma chave de API de produção chamada "${input.name}" foi criada na sua conta.`,
    ),
    button(input.keysUrl, 'Ver chaves de API'),
    note('Se não foi você ou alguém da sua equipe, revogue a chave agora.'),
  ]);
}

export function mcpConnectedEmail(input: {
  clientName: string;
  connectionsUrl: string;
}): RenderedEmail {
  return emailLayout('Novo aplicativo conectado', [
    paragraph(`${input.clientName} foi conectado à sua conta em produção.`),
    button(input.connectionsUrl, 'Ver conexões'),
    note('Se não reconhece essa conexão, desconecte-a agora.'),
  ]);
}

export function creditsExhaustedEmail(input: {
  billingUrl: string;
}): RenderedEmail {
  return emailLayout('Seus créditos acabaram', [
    paragraph(
      'Você usou todas as notas e não conseguimos emitir uma nota. Adicione notas ou mude de plano para voltar a emitir.',
    ),
    button(input.billingUrl, 'Adicionar créditos'),
  ]);
}

/** To the payer's owner: a workspace that uses its plan stopped at its monthly limit. */
export function workspaceLimitReachedEmail(input: {
  workspaceName: string | null;
  url: string;
}): RenderedEmail {
  const name = input.workspaceName ?? DEFAULT_WORKSPACE_NAME;
  return emailLayout(
    'Um workspace atingiu o limite de notas / A workspace reached its note limit',
    [
      paragraph(
        `O workspace ${name}, que usa o seu plano, atingiu o limite mensal de notas. Ele só volta a emitir no próximo período ou se você aumentar o limite.`,
      ),
      paragraph(
        `The workspace ${name}, which uses your plan, reached its monthly note limit. It can issue again in the next period or if you raise the limit.`,
      ),
      button(input.url, 'Ver o consumo / See usage'),
    ],
  );
}

/** To the payer's owner: someone in a shared workspace asked for more notes. */
export function workspaceLimitRequestedEmail(input: {
  workspaceName: string | null;
  url: string;
}): RenderedEmail {
  const name = input.workspaceName ?? DEFAULT_WORKSPACE_NAME;
  return emailLayout('Pedido de mais notas / Request for more notes', [
    paragraph(
      `Alguém do workspace ${name}, que usa o seu plano, pediu mais notas. Você pode aumentar o limite mensal dele.`,
    ),
    paragraph(
      `Someone in the workspace ${name}, which uses your plan, asked for more notes. You can raise its monthly limit.`,
    ),
    button(input.url, 'Ver o consumo / See usage'),
  ]);
}

export function paymentFailedEmail(input: {
  billingUrl: string;
}): RenderedEmail {
  return emailLayout('Não conseguimos cobrar sua assinatura', [
    paragraph(
      'O pagamento da sua assinatura falhou. Atualize a forma de pagamento para não perder o plano.',
    ),
    button(input.billingUrl, 'Atualizar pagamento'),
  ]);
}

export function subscriptionCanceledEmail(input: {
  billingUrl: string;
}): RenderedEmail {
  return emailLayout('Sua assinatura foi cancelada', [
    paragraph(
      `Sua assinatura do ${brandName()} foi cancelada. Veja seu plano e seus créditos na página de cobrança.`,
    ),
    button(input.billingUrl, 'Ver planos'),
  ]);
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'administrador',
  developer: 'desenvolvedor',
  billing: 'financeiro',
  viewer: 'só consulta',
};

export function memberInvitedEmail(input: {
  name?: string;
  role: string;
  inviterName?: string;
  workspaceName?: string | null;
  acceptUrl: string;
}): RenderedEmail {
  const workspace = input.workspaceName || DEFAULT_WORKSPACE_NAME;
  const who = input.inviterName
    ? `${input.inviterName} convidou você`
    : 'Você foi convidado';
  return emailLayout(`Convite para ${workspace} no ${brandName()}`, [
    ...(input.name?.trim() ? [paragraph(`Olá, ${input.name.trim()}.`)] : []),
    paragraph(
      `${who} para o workspace "${workspace}" no ${brandName()} como ${ROLE_LABELS[input.role] ?? input.role}.`,
    ),
    button(input.acceptUrl, 'Aceitar convite'),
    note(
      'Entre com este mesmo e-mail. O link vale por 7 dias e só pode ser usado uma vez. Se não esperava o convite, ignore este e-mail.',
    ),
  ]);
}

export function memberJoinedEmail(input: {
  name: string;
  email: string;
  role: string;
  membersUrl: string;
}): RenderedEmail {
  return emailLayout('Convite aceito', [
    paragraph(
      `${input.name || input.email} (${input.email}) aceitou o convite e já tem acesso à conta como ${ROLE_LABELS[input.role] ?? input.role}.`,
    ),
    button(input.membersUrl, 'Ver membros'),
    note('Se não reconhece essa pessoa, remova o acesso na página de membros.'),
  ]);
}

const EXPIRING_COMPANIES_SHOWN = 20;

export function certificateExpiringEmail(input: {
  /** Names only, never the tax id. */
  companyNames: string[];
  stage: 30 | 7 | 0;
  validUntil: string;
  certificateUrl: string;
  /** 'proxy': the certificate belongs to an accountant who acts for several companies. */
  purpose?: 'company' | 'proxy';
  holderName?: string | null;
}): RenderedEmail {
  const shared = input.purpose === 'proxy' || input.companyNames.length > 1;
  const names = input.companyNames;
  const subject =
    input.stage === 0
      ? 'Certificado digital vencido'
      : `Certificado digital vence em ${input.stage} dias`;
  if (!shared) {
    return emailLayout(subject, [
      paragraph(
        input.stage === 0
          ? `O certificado digital da empresa ${names[0]} venceu em ${input.validUntil}. Enquanto não for trocado, não é possível emitir notas.`
          : `O certificado digital da empresa ${names[0]} vence em ${input.validUntil}. Depois dessa data não será possível emitir notas.`,
      ),
      button(input.certificateUrl, 'Enviar novo certificado'),
    ]);
  }
  const certificate =
    input.purpose === 'proxy'
      ? `O certificado do procurador${input.holderName ? ` ${input.holderName}` : ''}`
      : 'O certificado digital';
  const listed = names.slice(0, EXPIRING_COMPANIES_SHOWN);
  const rest = names.length - listed.length;
  return emailLayout(subject, [
    paragraph(
      input.stage === 0
        ? `${certificate} venceu em ${input.validUntil}. Enquanto não for trocado, não é possível emitir notas das empresas abaixo.`
        : `${certificate} vence em ${input.validUntil}. Depois dessa data não será possível emitir notas das empresas abaixo.`,
    ),
    paragraph(
      listed.join(', ') + (rest > 0 ? ` e mais ${rest} empresa(s).` : '.'),
    ),
    button(input.certificateUrl, 'Enviar novo certificado'),
  ]);
}

/** `NFS-e 123`, or just "A nota" when the number is not known. */
function invoiceLabel(nfseNumber: number | null): string {
  return nfseNumber ? `A NFS-e ${nfseNumber}` : 'Uma nota';
}

export function invoiceCancelledOnPortalEmail(input: {
  nfseNumber: number | null;
  reason: string | null;
  invoiceUrl: string;
}): RenderedEmail {
  return emailLayout('Uma nota foi cancelada no portal', [
    paragraph(
      `${invoiceLabel(input.nfseNumber)} foi cancelada direto no portal nacional da NFS-e, não pelo ${brandName()}. Ela já aparece como cancelada no painel.`,
    ),
    ...(input.reason ? [paragraph(`Motivo informado: ${input.reason}`)] : []),
    button(input.invoiceUrl, 'Ver nota'),
  ]);
}

export function invoiceRejectedByTakerEmail(input: {
  nfseNumber: number | null;
  reason: string | null;
  invoiceUrl: string;
}): RenderedEmail {
  return emailLayout('O cliente rejeitou uma nota', [
    paragraph(
      `${invoiceLabel(input.nfseNumber)} foi rejeitada pelo tomador no portal nacional. Ela continua autorizada, mas vale conversar com o cliente.`,
    ),
    ...(input.reason ? [paragraph(`Motivo informado: ${input.reason}`)] : []),
    button(input.invoiceUrl, 'Ver nota'),
  ]);
}

export function invoiceBlockedOnPortalEmail(input: {
  nfseNumber: number | null;
  invoiceUrl: string;
}): RenderedEmail {
  return emailLayout('Uma nota foi bloqueada pelo município', [
    paragraph(
      `${invoiceLabel(input.nfseNumber)} foi bloqueada pelo município por ofício. Ela continua autorizada, mas procure a prefeitura para entender o motivo.`,
    ),
    button(input.invoiceUrl, 'Ver nota'),
  ]);
}

/** An off-line NFC-e is 20 hours old and the SEFAZ still has not received it. */
export function nfceContingencyDeadlineEmail(input: {
  number: number | null;
  deadline: string;
  documentUrl: string;
}): RenderedEmail {
  const label = input.number ? `A NFC-e ${input.number}` : 'Uma NFC-e';
  return emailLayout('Uma NFC-e em contingência ainda não foi enviada', [
    paragraph(
      `${label} foi emitida em contingência off-line, já está com o consumidor e ainda não chegou à SEFAZ. O prazo para enviar é ${input.deadline}.`,
    ),
    paragraph(
      'Continuamos tentando sozinhos. Se a SEFAZ continuar fora do ar perto do prazo, fale com o seu contador.',
    ),
    button(input.documentUrl, 'Ver nota'),
  ]);
}

/** A webhook gave up after every retry. No url, secret or body: only which event, and where to look. */
export function webhookDeliveryFailedEmail(input: {
  eventType: string;
  webhooksUrl: string;
}): RenderedEmail {
  return emailLayout('Um aviso não chegou ao seu sistema', [
    paragraph(
      `Tentamos enviar o aviso "${input.eventType}" ao seu sistema várias vezes e não conseguimos. Envie de novo quando ele voltar a funcionar.`,
    ),
    button(input.webhooksUrl, 'Ver avisos enviados'),
    note('Você recebe no máximo um e-mail por hora para cada webhook.'),
  ]);
}

export function pixExpiredEmail(input: { billingUrl: string }): RenderedEmail {
  return emailLayout('Seu Pix expirou', [
    paragraph(
      'O Pix expirou sem ser pago e nada foi cobrado. Se ainda quiser comprar, gere um novo.',
    ),
    button(input.billingUrl, 'Gerar novo Pix'),
  ]);
}

export function paymentMismatchEmail(input: {
  billingUrl: string;
}): RenderedEmail {
  return emailLayout('Recebemos um valor diferente no seu Pix', [
    paragraph(
      'O valor pago no Pix é diferente do valor da cobrança, por isso não liberamos os créditos nem o plano.',
    ),
    paragraph(
      `Escreva para ${supportEmail()} para resolvermos, ou gere um novo Pix com o valor correto.`,
    ),
    button(input.billingUrl, 'Ver cobrança'),
  ]);
}

/** The month package for the accountant: a download link, never an attachment. */
export function accountantPackageEmail(input: {
  companyName: string;
  companyTaxId: string;
  /** "novembro de 2026" */
  monthLabel: string;
  count: number;
  /** "R$ 12.345,67" */
  total: string;
  downloadUrl: string;
  /** "18/11/2026" */
  expiresOn: string;
}): RenderedEmail {
  const cnpj = formatCnpj(input.companyTaxId);
  return emailLayout(
    `Notas fiscais de ${input.companyName}, ${input.monthLabel}`,
    [
      paragraph(
        `${input.companyName} (CNPJ ${cnpj}) enviou o pacote das notas fiscais de serviço (NFS-e) de ${input.monthLabel}.`,
      ),
      details([
        ['Notas', String(input.count)],
        ['Valor total', input.total],
      ]),
      paragraph(
        'O pacote traz o XML e o PDF de cada nota e uma planilha de resumo (resumo.csv). O valor total não inclui as notas canceladas.',
      ),
      button(input.downloadUrl, 'Baixar o pacote'),
      note(
        `O link vale até ${input.expiresOn} e abre sem login. Não o encaminhe a quem não deva ver essas notas.`,
      ),
    ],
  );
}

function formatTaxId(taxId: string): string {
  return formatCnpj(taxId);
}

/** Sent once to an accountant's address when a company sets it, so a wrong address is noticed. */
export function accountantWelcomeEmail(input: {
  companyName: string;
  companyTaxId: string;
}): RenderedEmail {
  return emailLayout('Você vai receber as notas fiscais de uma empresa', [
    paragraph(
      `A empresa ${input.companyName} (CNPJ ${formatTaxId(input.companyTaxId)}) vai enviar as notas fiscais do mês para este e-mail todo dia 1º pela ${brandName()}.`,
    ),
    note('Se não for você, ignore este e-mail e avise a empresa.'),
  ]);
}

export function accountantPackageEmptyEmail(input: {
  companyName: string;
  monthLabel: string;
  companyUrl: string;
}): RenderedEmail {
  return emailLayout('Não enviamos o pacote ao contador', [
    paragraph(
      `Não enviamos ao seu contador o pacote de ${input.monthLabel} da empresa ${input.companyName} porque não houve notas no mês.`,
    ),
    paragraph(
      'Se você emitiu notas por outro meio, avise o contador por conta própria.',
    ),
    button(input.companyUrl, 'Abrir a empresa'),
  ]);
}

export function accountantPackageTooLargeEmail(input: {
  companyName: string;
  monthLabel: string;
  count: number;
  limit: number;
  companyUrl: string;
}): RenderedEmail {
  return emailLayout('O pacote do contador ficou grande demais', [
    paragraph(
      `Não enviamos ao seu contador o pacote de ${input.monthLabel} da empresa ${input.companyName}: o mês teve ${input.count} notas e o pacote comporta até ${input.limit}.`,
    ),
    paragraph(
      `Escreva para ${supportEmail()} que enviamos o pacote em partes.`,
    ),
    button(input.companyUrl, 'Abrir a empresa'),
  ]);
}

export function accountantPackageFailedEmail(input: {
  companyName: string;
  monthLabel: string;
  companyUrl: string;
}): RenderedEmail {
  return emailLayout('Não conseguimos enviar o pacote ao contador', [
    paragraph(
      `Não conseguimos enviar ao seu contador o pacote de ${input.monthLabel} da empresa ${input.companyName}.`,
    ),
    paragraph(
      'Você pode baixar o pacote no painel ou tentar o envio de novo pela página da empresa.',
    ),
    button(input.companyUrl, 'Abrir a empresa'),
  ]);
}

export interface ManualReviewNote {
  /** "NFS-e 123", "NF-e 45"... */
  label: string;
  url: string;
  reason: string | null;
}

/**
 * Notes the government did not confirm yet, still waiting for a person after days. `final` is the
 * second warning: the automatic look at the note is about to stop.
 */
export function manualReviewWarningEmail(input: {
  notes: ManualReviewNote[];
  more: number;
  final: boolean;
}): RenderedEmail {
  const count = input.notes.length + input.more;
  const one = count === 1;
  return emailLayout(
    one
      ? 'Uma nota está em revisão manual'
      : `${count} notas estão em revisão manual`,
    [
      paragraph(
        one
          ? `O governo ainda não confirmou se esta nota foi emitida. Por segurança, o ${brandName()} não emite de novo sozinho para não duplicar a nota.`
          : `O governo ainda não confirmou se estas notas foram emitidas. Por segurança, o ${brandName()} não emite de novo sozinho para não duplicar as notas.`,
      ),
      ...(input.final
        ? [
            paragraph(
              `Elas já passam de 25 dias e logo o ${brandName()} para de perguntar ao governo por conta própria. Resolva agora.`,
            ),
          ]
        : []),
      details(
        input.notes.map((n): [string, string] => [
          n.label,
          n.reason ? `${n.reason} ${n.url}` : n.url,
        ]),
      ),
      ...(input.more > 0
        ? [note(`E mais ${input.more}: veja todas no painel.`)]
        : []),
      paragraph(
        `O que você pode fazer: abra a nota e escolha "Tentar de novo" (o ${brandName()} pergunta ao governo e, se a nota existir, ela é autorizada, sem duplicar) ou "Descartar" (só encerra a nota e devolve o crédito se o governo confirmar que ela não existe).`,
      ),
      button(
        input.notes[0].url,
        one ? 'Abrir a nota' : 'Abrir a primeira nota',
      ),
    ],
  );
}

/** The same warning for the platform team: which workspace, how many notes and how old. */
export function manualReviewOpsEmail(input: {
  tenantId: string;
  count: number;
  final: boolean;
  rows: Array<[string, string]>;
}): RenderedEmail {
  return emailLayout(
    `[${brandName()}] Notas em revisão manual há dias (${input.count})`,
    [
      paragraph(
        `O workspace ${input.tenantId} tem ${input.count} nota(s) em revisão manual ${input.final ? 'perto do limite de consulta automática' : 'há alguns dias'}. Os administradores do workspace foram avisados.`,
      ),
      details(input.rows),
    ],
    { logo: false },
  );
}

/** Amounts of the yearly MEI limit, already formatted ("R$ 1.250,00"). */
export interface MeiLimitEmailInput {
  /** 80: the revenue reached 80% of the limit. 100: it passed the limit. */
  level: 80 | 100;
  companyName: string;
  year: number;
  billed: string;
  limit: string;
  /** What is left up to the limit, or how far over it the year is (`over`). */
  difference: string;
  over: boolean;
  tolerance: string;
  percent: string;
  url: string;
}

/**
 * The warning that the yearly revenue of a MEI reached 80% of the limit, or passed it. It says what
 * the tolerance means; it never asks for anything: the MEI keeps issuing.
 */
export function meiLimitEmail(input: MeiLimitEmailInput): RenderedEmail {
  const passed = input.level === 100;
  return emailLayout(
    passed
      ? `${input.companyName} passou do teto do MEI`
      : `${input.companyName} chegou a ${input.percent} do teto do MEI`,
    [
      paragraph(
        passed
          ? `O faturamento de ${input.year} de ${input.companyName} passou do teto anual do MEI.`
          : `O faturamento de ${input.year} de ${input.companyName} já chegou perto do teto anual do MEI.`,
      ),
      details([
        [`Já faturado em ${input.year}`, input.billed],
        ['Teto do MEI', input.limit],
        [
          input.over ? 'Passou do teto em' : 'Ainda cabe até o teto',
          input.difference,
        ],
        ['Tolerância (20% acima)', `até ${input.tolerance}`],
      ]),
      paragraph(
        'O que a tolerância significa: se o ano fechar até 20% acima do teto, o MEI paga imposto sobre o que passou e vira ME (microempresa) no ano seguinte. Se passar de 20%, a exclusão do MEI vale desde janeiro, com imposto de todo o ano.',
      ),
      note(
        `O ${brandName()} continua emitindo as notas: este é só um aviso. O total soma as notas emitidas pelo ${brandName()}, as NFS-e emitidas fora dele que o portal nacional mostra e o valor que você informou como faturado fora do ${brandName()}. NF-e e NFC-e emitidas em outros sistemas só entram se você informar o valor.`,
      ),
      button(input.url, 'Ver o teto do MEI'),
    ],
  );
}

export type DeletionNoticeInput = {
  kind: 'requested' | 'reminder' | 'completed';
  target: 'workspace' | 'account';
  workspaceName: string | null;
  scheduledAt: Date;
  settingsUrl: string;
};

/** Portuguese and English in one message: no language is recorded for a person. */
export function deletionNoticeEmail(input: DeletionNoticeInput): RenderedEmail {
  const day = (locale: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: 'long',
      timeZone: 'America/Sao_Paulo',
    }).format(input.scheduledAt);
  const name = input.workspaceName ?? DEFAULT_WORKSPACE_NAME;
  const account = input.target === 'account';
  const pt = account ? 'sua conta' : `o workspace ${name}`;
  const en = account ? 'your account' : `the workspace ${name}`;
  const what = {
    pt: 'as notas fiscais com XML e PDF, empresas, certificados e todos os outros dados',
    en: 'invoices with XML and PDF, companies, certificates and all other data',
  };
  if (input.kind === 'completed')
    return emailLayout('Exclusão concluída / Deletion completed', [
      paragraph(
        `Apagamos definitivamente ${pt}, com ${what.pt}. Guardamos só o registro dos pagamentos recebidos e um código derivado do seu e-mail, para não conceder as notas grátis de novo.`,
      ),
      paragraph(
        `We permanently deleted ${en}, with ${what.en}. We only keep the record of payments received and a code derived from your e-mail, so the free invoices are not granted again.`,
      ),
    ]);
  const soon = input.kind === 'reminder';
  return emailLayout(
    soon
      ? 'Faltam poucos dias para a exclusão / Deletion is a few days away'
      : 'Exclusão agendada / Deletion scheduled',
    [
      paragraph(
        `Em ${day('pt-BR')} vamos apagar definitivamente ${pt}, com ${what.pt}. Até lá, dá só para consultar e baixar. Baixe os XML e PDF antes dessa data.`,
      ),
      paragraph(
        `On ${day('en-US')} we will permanently delete ${en}, with ${what.en}. Until then it is read-only. Download your XML and PDF files before that date.`,
      ),
      button(input.settingsUrl, 'Desfazer ou baixar / Undo or download'),
      note(
        'Desfazer não reativa o plano, as chaves de API, as conexões nem os agendamentos. / Undoing does not turn the plan, API keys, connections or schedules back on.',
      ),
    ],
  );
}
