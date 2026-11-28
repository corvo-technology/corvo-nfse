import {
  renderDownloadPage,
  renderInvalidLinkPage,
  type DownloadView,
} from './http/download-page.html';

const TOKEN = 'T'.repeat(43);
const view: DownloadView = {
  kind: 'nfse',
  issuer: 'Acme & Filhos',
  number: '42',
  amount: 'R$ 1.500,00',
  issueDate: '28/11/2026',
  state: 'available',
  isTest: false,
};

describe('download page', () => {
  it('shows the note and the two download buttons', () => {
    const html = renderDownloadPage(view, TOKEN);
    expect(html).toContain('NFS-e nº 42');
    expect(html).toContain('Acme &amp; Filhos');
    expect(html).toContain('R$ 1.500,00');
    expect(html).toContain('28/11/2026');
    expect(html).toContain(`href="/d/${TOKEN}/pdf">Baixar PDF`);
    expect(html).toContain(`href="/d/${TOKEN}/xml">Baixar XML`);
    expect(html).toContain('noindex,nofollow');
    expect(html).not.toContain('<script');
  });

  it.each([
    ['nfe', 'NF-e nº 42'],
    ['nfce', 'NFC-e nº 42'],
  ] as const)('names a %s note', (kind, title) => {
    expect(renderDownloadPage({ ...view, kind }, TOKEN)).toContain(title);
  });

  it('says the note was cancelled, with the date, and offers no download', () => {
    const html = renderDownloadPage(
      { ...view, state: 'cancelled', cancelledAt: '30/11/2026' },
      TOKEN,
    );
    expect(html).toContain('Nota cancelada em 30/11/2026');
    expect(html).not.toContain('Baixar PDF');
    expect(html).not.toContain('Baixar XML');
    expect(html).not.toContain('/pdf');
  });

  it('says the cancellation is under way, with no date and no download', () => {
    const html = renderDownloadPage({ ...view, state: 'cancelling' }, TOKEN);
    expect(html).toContain('Nota em cancelamento');
    expect(html).not.toContain('Baixar PDF');
  });

  it('warns that a test note has no fiscal value', () => {
    expect(renderDownloadPage({ ...view, isTest: true }, TOKEN)).toContain(
      'não tem valor fiscal',
    );
  });

  it('has a page for an invalid or replaced link', () => {
    const html = renderInvalidLinkPage();
    expect(html).toContain('Link inválido ou substituído');
    expect(html).not.toContain('Baixar');
  });
});
