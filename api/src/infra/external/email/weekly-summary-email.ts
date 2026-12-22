import { escapeHtml, type RenderedEmail } from './email-templates';

/**
 * The weekly summary: a personal note from the founder, in Corvo's look (dark header with the
 * mark and mint accent, warm paper behind a white card). Email-safe: tables, inline styles,
 * 600px, text/plain twin, and a dark-mode override for the clients that honor it.
 */

const LOGO_URL = 'https://www.corvo.tech/icon-192.png';
const INK = '#0d0d0c';
const INK_2 = '#4a4944';
const MUTED = '#77756d';
const PAPER = '#e9e7df';
const LINE = '#ecebe4';
const MINT = '#4ddba7';
const GREEN_TEXT = '#1d7a52';
const RED_TEXT = '#b4532e';
const WARN_BG = '#fbf6e6';
const WARN_LINE = '#eadfae';
const FONT =
  "'Instrument Sans',-apple-system,'Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif";

export type WeeklyChange =
  | { kind: 'none' }
  | { kind: 'new' }
  | { kind: 'flat' }
  | { kind: 'up'; percent: number }
  | { kind: 'down'; percent: number };

export type WeeklyAttention = {
  /** Plain text, also used in the text/plain version. */
  text: string;
  /** Where the line leads; the line is not a link when absent. */
  url?: string;
};

export type WeeklySummaryEmailInput = {
  /** The reader's first name; empty when the account has none. */
  name: string;
  /** Given only to a reader who belongs to more than one workspace. */
  workspaceName?: string;
  /** "23/11 – 29/11" */
  weekLabel: string;
  attention: WeeklyAttention[];
  dashboardUrl: string;
  unsubscribeUrl: string;
  /** Present for a week with notes; absent gives the short version. */
  stats?: {
    count: number;
    /** "R$ 38.420" (no cents: it is the headline). */
    total: string;
    countChange: WeeklyChange;
    valueChange: WeeklyChange;
    byType: Array<{ label: string; count: number; total: string }>;
    /** Only when the workspace issued from more than one company. */
    byCompany: Array<{ name: string; count: number; total: string }>;
    topCustomers: Array<{ name: string; total: string }>;
  };
};

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

function changeText(
  noun: string,
  change: WeeklyChange,
): { arrow: string; text: string; tone: 'up' | 'down' | 'flat' } | null {
  switch (change.kind) {
    case 'up':
      return { arrow: '↑', text: `${change.percent}% ${noun}`, tone: 'up' };
    case 'down':
      return { arrow: '↓', text: `${change.percent}% ${noun}`, tone: 'down' };
    case 'flat':
      return { arrow: '→', text: `${noun} iguais`, tone: 'flat' };
    default:
      return null;
  }
}

/** "↑ 12% nas notas · ↓ 3% no valor vs. semana passada", or a plain sentence when there is no base. */
function changeLine(stats: NonNullable<WeeklySummaryEmailInput['stats']>): {
  html: string;
  text: string;
} | null {
  if (stats.countChange.kind === 'none') return null;
  if (stats.countChange.kind === 'new')
    return {
      html: `<span style="color:${GREEN_TEXT};font-weight:600">Semana de estreia</span> <span style="color:${MUTED}">· a semana passada não teve notas</span>`,
      text: 'Semana de estreia: a semana passada não teve notas.',
    };
  const parts = [
    changeText(
      stats.countChange.kind === 'flat' ? 'notas' : 'nas notas',
      stats.countChange,
    ),
    stats.valueChange.kind === 'new' || stats.valueChange.kind === 'none'
      ? null
      : changeText(
          stats.valueChange.kind === 'flat' ? 'valor' : 'no valor',
          stats.valueChange,
        ),
  ].filter((part): part is NonNullable<typeof part> => part !== null);
  const color = (tone: 'up' | 'down' | 'flat') =>
    tone === 'up' ? GREEN_TEXT : tone === 'down' ? RED_TEXT : MUTED;
  return {
    html:
      parts
        .map(
          (part) =>
            `<span style="color:${color(part.tone)};font-weight:600">${part.arrow} ${escapeHtml(part.text)}</span>`,
        )
        .join(`<span style="color:${MUTED}"> &nbsp;·&nbsp; </span>`) +
      `<span style="color:${MUTED}"> vs. semana passada</span>`,
    text: `${parts.map((part) => `${part.arrow} ${part.text}`).join(' · ')} vs. semana passada`,
  };
}

function subjectOf(input: WeeklySummaryEmailInput): string {
  if (input.stats)
    return `Sua semana na Corvo: ${plural(input.stats.count, 'nota', 'notas')}, ${input.stats.total}`;
  return input.attention.length > 0
    ? `Sua semana na Corvo: ${input.attention.length === 1 ? 'algo pede' : 'alguns pontos pedem'} atenção`
    : 'Sua semana na Corvo: semana tranquila';
}

function sectionTitle(label: string): string {
  return `<tr><td class="muted" style="padding:28px 32px 8px;font-family:${FONT};font-size:12px;line-height:16px;letter-spacing:0.08em;text-transform:uppercase;font-weight:700;color:${MUTED}">${escapeHtml(label)}</td></tr>`;
}

function dataTable(
  head: [string, string, string],
  rows: Array<[string, string, string]>,
): string {
  const th = (value: string, align: string) =>
    `<td class="muted line" align="${align}" style="padding:8px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:12px;color:${MUTED}">${escapeHtml(value)}</td>`;
  const td = (value: string, align: string, bold = false) =>
    `<td class="line ink" align="${align}" style="padding:12px 0;${align === 'left' ? 'width:50%;word-break:break-word;' : 'white-space:nowrap;padding-left:12px;'}border-bottom:1px solid ${LINE};font-family:${FONT};font-size:15px;line-height:20px;color:${INK};${bold ? 'font-weight:600;' : ''}">${escapeHtml(value)}</td>`;
  return `<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">
<tr>${th(head[0], 'left')}${th(head[1], 'right')}${th(head[2], 'right')}</tr>
${rows.map(([a, b, c]) => `<tr>${td(a, 'left')}${td(b, 'right')}${td(c, 'right', true)}</tr>`).join('\n')}
</table></td></tr>`;
}

/**
 * Companies: the name (it may be long) and the count share the left cell, the value sits on the
 * right and never wraps. Two columns instead of three, so a phone keeps room for the name.
 */
function companyTable(
  rows: Array<{ name: string; count: number; total: string }>,
): string {
  const cellStyle = `padding:12px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:15px;line-height:20px;color:${INK}`;
  return `<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">
<tr><td class="muted line" style="padding:8px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:12px;color:${MUTED}">Empresa · notas</td><td class="muted line" align="right" style="padding:8px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:12px;color:${MUTED}">Valor</td></tr>
${rows
  .map(
    (r) =>
      `<tr><td class="line ink" style="${cellStyle};word-break:break-word">${escapeHtml(r.name)}<br><span class="muted" style="font-size:13px;color:${MUTED}">${escapeHtml(plural(r.count, 'nota', 'notas'))}</span></td><td class="line ink" align="right" valign="top" style="${cellStyle};padding-left:12px;white-space:nowrap;font-weight:600">${escapeHtml(r.total)}</td></tr>`,
  )
  .join('\n')}
</table></td></tr>`;
}

/** The "Pede atenção" box. Easy to extend: any new row is one more `WeeklyAttention`. */
function attentionBlock(items: WeeklyAttention[]): string {
  if (items.length === 0) return '';
  return `<tr><td style="padding:28px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="warn" style="background:${WARN_BG};border:1px solid ${WARN_LINE};border-radius:12px"><tr><td style="padding:16px 20px 8px;font-family:${FONT};font-size:12px;line-height:16px;letter-spacing:0.08em;text-transform:uppercase;font-weight:700;color:#8a6d1f">Pede atenção</td></tr>
${items
  .map(
    (item) =>
      `<tr><td class="ink" style="padding:4px 20px 12px;font-family:${FONT};font-size:15px;line-height:22px;color:${INK}"><span style="color:#8a6d1f">&bull;</span>&nbsp; ${
        item.url
          ? `<a href="${escapeHtml(item.url)}" class="ink" style="color:${INK};text-decoration:underline">${escapeHtml(item.text)}</a>`
          : escapeHtml(item.text)
      }</td></tr>`,
  )
  .join('\n')}
</table></td></tr>`;
}

/**
 * The headline numbers. Short ones sit on one line at 44px. Long ones (12.345 notas, R$ 12.345.678,90)
 * go on two lines at a smaller size, and a phone-width rule shrinks them again, so nothing can
 * run past the card at 360px.
 */
export function bigNumbers(count: number, total: string): string {
  const countText = plural(count, 'nota', 'notas');
  const longest = Math.max(countText.length, total.length);
  const together = `${countText} · ${total}`.length <= 22;
  const size = together ? 44 : longest <= 11 ? 40 : longest <= 14 ? 34 : 28;
  const style = `padding:4px 32px 0;font-family:${FONT};font-size:${size}px;line-height:${size + 6}px;font-weight:700;letter-spacing:-0.02em;word-break:break-word;color:${INK}`;
  const body = together
    ? `${escapeHtml(countText)}<span style="color:${MUTED};font-weight:400"> &middot; </span>${escapeHtml(total)}`
    : `${escapeHtml(countText)}<br>${escapeHtml(total)}`;
  return `<tr><td class="ink big${size < 40 ? ' big-long' : ''}" style="${style}">${body}</td></tr>`;
}

const DARK_CSS = `
@media (prefers-color-scheme: dark) {
  body, .page { background:#0a0a0a !important; }
  .card { background:#121212 !important; border-color:#262626 !important; }
  .ink { color:#ededec !important; }
  .soft { color:#b8b8b4 !important; }
  .muted { color:#8f8f8f !important; }
  .line { border-color:#262626 !important; }
  .warn { background:#1c1810 !important; border-color:#3a3220 !important; }
}`;

export function weeklySummaryEmail(
  input: WeeklySummaryEmailInput,
): RenderedEmail {
  const subject = input.workspaceName
    ? `${input.workspaceName}: ${subjectOf(input)}`
    : subjectOf(input);
  const who = firstName(input.name);
  const stats = input.stats;
  const change = stats ? changeLine(stats) : null;

  const greeting = stats
    ? `${who ? `${who}, sua` : 'Sua'} semana:`
    : `${who ? `${who}, semana` : 'Semana'} parada por aqui.`;
  const preheader = stats
    ? `${plural(stats.count, 'nota emitida', 'notas emitidas')}, ${stats.total}.`
    : 'Sua conta está pronta para emitir quando precisar.';

  const headline = stats
    ? `<tr><td class="ink" style="padding:6px 32px 0;font-family:${FONT};font-size:18px;line-height:26px;color:${INK_2}"><span class="soft">${escapeHtml(greeting)}</span></td></tr>
${bigNumbers(stats.count, stats.total)}
${change ? `<tr><td style="padding:10px 32px 0;font-family:${FONT};font-size:14px;line-height:20px">${change.html}</td></tr>` : ''}`
    : `<tr><td class="ink" style="padding:6px 32px 0;font-family:${FONT};font-size:30px;line-height:38px;font-weight:700;letter-spacing:-0.02em;color:${INK}">${escapeHtml(greeting)}</td></tr>
<tr><td class="soft" style="padding:10px 32px 0;font-family:${FONT};font-size:17px;line-height:26px;color:${INK_2}">Sua conta está pronta para emitir quando precisar.</td></tr>`;

  const tables = stats
    ? [
        stats.byType.length > 0
          ? sectionTitle('Por tipo') +
            dataTable(
              ['Tipo', 'Notas', 'Valor'],
              stats.byType.map((r) => [
                r.label,
                r.count.toLocaleString('pt-BR'),
                r.total,
              ]),
            )
          : '',
        stats.byCompany.length > 0
          ? sectionTitle('Por empresa') + companyTable(stats.byCompany)
          : '',
        stats.topCustomers.length > 0
          ? sectionTitle('Clientes da semana') +
            `<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${stats.topCustomers
              .map(
                (c, i) =>
                  `<tr><td class="line ink" style="word-break:break-word;padding:12px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:15px;line-height:20px;color:${INK}"><span class="muted" style="color:${MUTED}">${i + 1}.</span>&nbsp; ${escapeHtml(c.name)}</td><td class="line ink" align="right" style="padding:12px 0 12px 12px;white-space:nowrap;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;color:${INK}">${escapeHtml(c.total)}</td></tr>`,
              )
              .join('')}</table></td></tr>`
          : '',
      ].join('\n')
    : '';

  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(subject)}</title>
<style>${DARK_CSS}
@media (max-width:620px) { .card { border-radius:0 !important; } .big { font-size:32px !important; line-height:38px !important; } .big-long { font-size:26px !important; line-height:32px !important; } }</style></head>
<body class="page" style="margin:0;padding:0;background:${PAPER};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${PAPER}">${escapeHtml(preheader)}${'&nbsp;&zwnj;'.repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="page" style="background:${PAPER}"><tr><td align="center" style="padding:28px 12px 40px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="vertical-align:middle"><img src="${LOGO_URL}" width="36" height="36" alt="Corvo" style="display:block;border:0;border-radius:9px"></td><td style="vertical-align:middle;padding-left:10px;font-family:${FONT};font-size:19px;font-weight:700;letter-spacing:-0.01em;color:${INK}" class="ink">Corvo</td></tr></table></td></tr>
<tr><td class="card" style="background:#ffffff;border:1px solid #dcdad0;border-radius:16px;overflow:hidden">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td bgcolor="#0a0a0a" style="background:#0a0a0a;padding:14px 32px;font-family:${FONT};font-size:12px;line-height:16px;letter-spacing:0.1em;font-weight:700;color:${MINT}">RESUMO DA SEMANA &nbsp;&middot;&nbsp; ${escapeHtml(input.weekLabel)}</td></tr>
<tr><td style="padding:26px 0 0"></td></tr>
${input.workspaceName ? `<tr><td class="muted" style="padding:0 32px 4px;font-family:${FONT};font-size:14px;line-height:20px;font-weight:600;word-break:break-word;color:${MUTED}">${escapeHtml(input.workspaceName)}</td></tr>` : ''}
${headline}
${attentionBlock(input.attention)}
${tables}
<tr><td style="padding:32px 32px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${MINT}" style="background:${MINT};border-radius:10px"><a href="${escapeHtml(input.dashboardUrl)}" style="display:inline-block;padding:15px 30px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:700;color:#06231a;text-decoration:none;border-radius:10px">Ver painel completo</a></td></tr></table></td></tr>
<tr><td class="ink" style="padding:32px 32px 0;font-family:${FONT};font-size:16px;line-height:24px;color:${INK}">Bom fim de semana.<br><strong style="font-size:17px">Pedro</strong><br><span class="muted" style="font-size:13px;color:${MUTED}">Fundador da Corvo</span></td></tr>
<tr><td style="padding:32px 0 0"></td></tr>
</table></td></tr>
<tr><td class="muted" align="center" style="padding:20px 16px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED}">Você recebe porque tem conta na Corvo &middot; <a href="${escapeHtml(input.unsubscribeUrl)}" class="muted" style="color:${MUTED};text-decoration:underline">Parar de receber o resumo semanal</a></td></tr>
</table></td></tr></table></body></html>`;

  const lines: string[] = [`RESUMO DA SEMANA · ${input.weekLabel}`, ''];
  if (input.workspaceName) lines.push(input.workspaceName);
  if (stats) {
    lines.push(
      `${greeting} ${plural(stats.count, 'nota', 'notas')}, ${stats.total}`,
    );
    if (change) lines.push(change.text);
  } else {
    lines.push(greeting, 'Sua conta está pronta para emitir quando precisar.');
  }
  if (input.attention.length > 0) {
    lines.push('', 'Pede atenção');
    for (const item of input.attention)
      lines.push(`· ${item.text}${item.url ? ` → ${item.url}` : ''}`);
  }
  if (stats) {
    if (stats.byType.length > 0) {
      lines.push('', 'Por tipo (notas, valor)');
      for (const r of stats.byType)
        lines.push(
          `· ${r.label}: ${r.count.toLocaleString('pt-BR')} · ${r.total}`,
        );
    }
    if (stats.byCompany.length > 0) {
      lines.push('', 'Por empresa (notas, valor)');
      for (const r of stats.byCompany)
        lines.push(
          `· ${r.name}: ${r.count.toLocaleString('pt-BR')} · ${r.total}`,
        );
    }
    if (stats.topCustomers.length > 0) {
      lines.push('', 'Clientes da semana');
      stats.topCustomers.forEach((c, i) =>
        lines.push(`${i + 1}. ${c.name} · ${c.total}`),
      );
    }
  }
  lines.push(
    '',
    `Ver painel completo: ${input.dashboardUrl}`,
    '',
    'Bom fim de semana.',
    'Pedro',
    'Fundador da Corvo',
    '',
    '--',
    `Você recebe porque tem conta na Corvo. Parar de receber o resumo semanal: ${input.unsubscribeUrl}`,
  );

  return { subject, html, text: lines.join('\n') };
}
