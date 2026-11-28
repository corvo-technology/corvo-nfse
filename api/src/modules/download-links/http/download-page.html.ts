import { escapeHtml } from '@/infra/external/email/email-templates';
import type { DownloadLinkKind } from '../infra/download-link.repository';

/** What the page says about a note. Nothing about the customer: only the note itself. */
export interface DownloadView {
  kind: DownloadLinkKind;
  /** Trade name of the issuer. */
  issuer: string;
  number: string;
  /** Already formatted: `R$ 1.234,56`. */
  amount: string;
  /** Already formatted: `28/11/2026`. */
  issueDate: string;
  state: 'available' | 'cancelling' | 'cancelled';
  /** Already formatted; only for a cancelled note whose date is known. */
  cancelledAt?: string;
  isTest: boolean;
}

const KIND_LABEL: Record<DownloadLinkKind, string> = {
  nfse: 'NFS-e',
  nfe: 'NF-e',
  nfce: 'NFC-e',
};

export const kindLabel = (kind: DownloadLinkKind): string => KIND_LABEL[kind];

/** Strict policy for these pages: no script, no external file, no frame; only the inline style below. */
export const DOWNLOAD_PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const STYLE = `
*{box-sizing:border-box}
body{margin:0;padding:24px 16px;background:#fafafa;color:#18181b;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;line-height:1.5}
main{max-width:440px;margin:32px auto;padding:28px;background:#fff;border:1px solid #e4e4e7;border-radius:16px}
h1{margin:0 0 4px;font-size:20px}
.issuer{margin:0 0 20px;color:#52525b}
dl{margin:0 0 24px;display:grid;grid-template-columns:auto 1fr;gap:6px 16px;font-size:15px}
dt{color:#71717a}
dd{margin:0;text-align:right;word-break:break-word}
.actions{display:flex;flex-direction:column;gap:10px}
a.button{display:block;padding:12px 18px;text-align:center;font-size:15px;font-weight:600;color:#fff;background:#2f7a55;border-radius:10px;text-decoration:none}
a.button.secondary{color:#2f7a55;background:#fff;border:1px solid #2f7a55}
.notice{margin:0 0 20px;padding:12px 14px;font-size:15px;background:#fef2f2;border:1px solid #fecaca;border-radius:10px;color:#991b1b}
.test{margin:16px 0 0;font-size:13px;color:#71717a}
`;

function document(title: string, body: string): string {
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;
}

/** The page of one note: its data and, while it stands, the two download buttons. */
export function renderDownloadPage(view: DownloadView, token: string): string {
  const label = kindLabel(view.kind);
  const rows = [
    ['Número', view.number],
    ['Valor', view.amount],
    ['Data de emissão', view.issueDate],
  ]
    .map(
      ([name, value]) =>
        `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd>`,
    )
    .join('');
  let status = '';
  if (view.state === 'cancelled')
    status = `<p class="notice">Nota cancelada${view.cancelledAt ? ` em ${escapeHtml(view.cancelledAt)}` : ''}.</p>`;
  else if (view.state === 'cancelling')
    status = '<p class="notice">Nota em cancelamento.</p>';
  const actions =
    view.state === 'available'
      ? `<div class="actions"><a class="button" href="/d/${escapeHtml(token)}/pdf">Baixar PDF</a><a class="button secondary" href="/d/${escapeHtml(token)}/xml">Baixar XML</a></div>`
      : '';
  const test = view.isTest
    ? '<p class="test">Nota emitida em ambiente de teste (homologação): não tem valor fiscal.</p>'
    : '';
  return document(
    `${label} nº ${view.number}`,
    `<h1>${escapeHtml(label)} nº ${escapeHtml(view.number)}</h1><p class="issuer">${escapeHtml(view.issuer)}</p>${status}<dl>${rows}</dl>${actions}${test}`,
  );
}

/** Unknown, malformed or revoked token. */
export function renderInvalidLinkPage(): string {
  return document(
    'Link inválido',
    '<h1>Link inválido ou substituído</h1><p class="issuer">Este endereço não abre mais nenhuma nota. Peça a quem emitiu a nota que envie o e-mail novamente.</p>',
  );
}

/** The note exists but its files cannot be served right now. */
export function renderUnavailablePage(): string {
  return document(
    'Arquivo indisponível',
    '<h1>Arquivo indisponível</h1><p class="issuer">Não foi possível abrir o arquivo agora. Tente novamente em alguns minutos.</p>',
  );
}
