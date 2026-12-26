import type { Uf } from '@/modules/fiscal-core/domain/ports/authority.port';
import { AuthorityNotConfiguredError, ENDPOINTS_65 } from './endpoints';
import { NFCE_URLS, nfceUrlsFor } from './nfce-urls';
import { UF_TABLE } from './uf';
import { nfceSupported, supportedAuthorities } from './supported-authorities';

describe('NFC-e URLs per UF', () => {
  it('has the GO addresses in force, without scheme in urlChave', () => {
    expect(nfceUrlsFor('GO', 2)).toEqual({
      qrCode:
        'https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe',
      urlChave: 'www.sefaz.go.gov.br/nfce/consulta',
    });
    expect(nfceUrlsFor('GO', 1)).toEqual({
      qrCode: 'https://nfeweb.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe',
      urlChave: 'www.sefaz.go.gov.br/nfce/consulta',
    });
  });

  it.each([1, 2] as const)(
    'RJ has the official consultation URLs in tpAmb %s',
    (tpAmb) => {
      expect(nfceUrlsFor('RJ', tpAmb)).toEqual({
        qrCode: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode',
        urlChave: 'www.fazenda.rj.gov.br/nfce/consulta',
      });
    },
  );

  // [UF, qrCode P, qrCode H, urlChave P, urlChave H]: the exact texts, as published.
  it.each([
    [
      'AC',
      'http://www.sefaznet.ac.gov.br/nfce/qrcode',
      'http://www.hml.sefaznet.ac.gov.br/nfce/qrcode',
      'www.sefaznet.ac.gov.br/nfce/consulta',
      'www.sefaznet.ac.gov.br/nfce/consulta',
    ],
    [
      'AL',
      'http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp',
      'http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp',
      'www.sefaz.al.gov.br/nfce/consulta',
      'www.sefaz.al.gov.br/nfce/consulta',
    ],
    [
      'AP',
      'https://www.sefaz.ap.gov.br/nfce/nfcep.php',
      'https://www.sefaz.ap.gov.br/nfcehml/nfce.php',
      'www.sefaz.ap.gov.br/nfce/consulta',
      'www.sefaz.ap.gov.br/nfce/consulta',
    ],
    [
      'BA',
      'http://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx',
      'http://hnfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx',
      'www.sefaz.ba.gov.br/nfce/consulta',
      'http://hinternet.sefaz.ba.gov.br/nfce/consulta',
    ],
    [
      'CE',
      'http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html',
      'http://nfceh.sefaz.ce.gov.br/pages/ShowNFCe.html',
      'www.sefaz.ce.gov.br/nfce/consulta',
      'www.sefaz.ce.gov.br/nfce/consulta',
    ],
    [
      'DF',
      'http://www.fazenda.df.gov.br/nfce/qrcode',
      'http://www.fazenda.df.gov.br/nfce/qrcode',
      'www.fazenda.df.gov.br/nfce/consulta',
      'www.fazenda.df.gov.br/nfce/consulta',
    ],
    [
      'ES',
      'http://app.sefaz.es.gov.br/ConsultaNFCe/',
      'http://homologacao.sefaz.es.gov.br/ConsultaNFCe/',
      'www.sefaz.es.gov.br/nfce/consulta',
      'www.sefaz.es.gov.br/nfce/consulta',
    ],
    [
      'MG',
      'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml',
      'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml',
      'http://nfce.fazenda.mg.gov.br/portalnfce',
      'http://hnfce.fazenda.mg.gov.br/portalnfce/',
    ],
    [
      'MS',
      'http://www.dfe.ms.gov.br/nfce/qrcode',
      'http://www.dfe.ms.gov.br/nfce/qrcode',
      'www.dfe.ms.gov.br/nfce/consulta',
      'www.dfe.ms.gov.br/nfce/consulta',
    ],
    [
      'MT',
      'http://www.sefaz.mt.gov.br/nfce/consultanfce',
      'http://homologacao.sefaz.mt.gov.br/nfce/consultanfce',
      'http://www.sefaz.mt.gov.br/nfce/consultanfce',
      'http://homologacao.sefaz.mt.gov.br/nfce/consultanfce',
    ],
    [
      'PA',
      'https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam',
      'https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam',
      'www.sefa.pa.gov.br/nfce/consulta',
      'www.sefa.pa.gov.br/nfce/consulta',
    ],
    [
      'PB',
      'http://www.sefaz.pb.gov.br/nfce',
      'http://www.sefaz.pb.gov.br/nfcehom',
      'www.sefaz.pb.gov.br/nfce/consulta',
      'www.sefaz.pb.gov.br/nfcehom',
    ],
    [
      'PE',
      'http://nfce.sefaz.pe.gov.br/nfce/consulta',
      'http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta',
      'nfce.sefaz.pe.gov.br/nfce/consulta',
      'nfce.sefaz.pe.gov.br/nfce/consulta',
    ],
    [
      'PI',
      'http://www.sefaz.pi.gov.br/nfce/qrcode',
      'http://www.sefaz.pi.gov.br/nfce/qrcode',
      'www.sefaz.pi.gov.br/nfce/consulta',
      'www.sefaz.pi.gov.br/nfce/consulta',
    ],
    [
      'PR',
      'http://www.fazenda.pr.gov.br/nfce/qrcode',
      'http://www.fazenda.pr.gov.br/nfce/qrcode',
      'http://www.fazenda.pr.gov.br/nfce/consulta',
      'http://www.fazenda.pr.gov.br/nfce/consulta',
    ],
    [
      'RN',
      'https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx',
      'https://hom.nfce.sefaz.rn.gov.br/consultarNFCe.aspx',
      'www.set.rn.gov.br/nfce/consulta',
      'www.set.rn.gov.br/nfce/consulta',
    ],
    [
      'RO',
      'http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp',
      'http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp',
      'www.sefin.ro.gov.br/nfce/consulta',
      'www.sefin.ro.gov.br/nfce/consulta',
    ],
    [
      'RR',
      'https://www.sefaz.rr.gov.br/nfce/servlet/qrcode',
      'http://200.174.88.103:8080/nfce/servlet/qrcode',
      'www.sefaz.rr.gov.br/nfce/consulta',
      'www.sefaz.rr.gov.br/nfce/consulta',
    ],
    [
      'RS',
      'https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx',
      'https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx',
      'www.sefaz.rs.gov.br/nfce/consulta',
      'www.sefaz.rs.gov.br/nfce/consulta',
    ],
    [
      'SC',
      'https://sat.sef.sc.gov.br/nfce/consulta',
      'https://hom.sat.sef.sc.gov.br/nfce/consulta',
      'https://sat.sef.sc.gov.br/nfce/consulta',
      'https://hom.sat.sef.sc.gov.br/nfce/consulta',
    ],
    [
      'SE',
      'http://www.nfce.se.gov.br/nfce/qrcode',
      'http://www.hom.nfe.se.gov.br/nfce/qrcode',
      'http://www.nfce.se.gov.br/nfce/consulta',
      'http://www.hom.nfe.se.gov.br/nfce/consulta',
    ],
    [
      'TO',
      'http://www.sefaz.to.gov.br/nfce/qrcode',
      'http://homologacao.sefaz.to.gov.br/nfce/qrcode',
      'www.sefaz.to.gov.br/nfce/consulta',
      'http://homologacao.sefaz.to.gov.br/nfce/consulta.jsf',
    ],
  ] as const)(
    '%s has the published addresses',
    (uf, qrProduction, qrHomologation, chaveProduction, chaveHomologation) => {
      expect(nfceUrlsFor(uf, 1)).toEqual({
        qrCode: qrProduction,
        urlChave: chaveProduction,
      });
      expect(nfceUrlsFor(uf, 2)).toEqual({
        qrCode: qrHomologation,
        urlChave: chaveHomologation,
      });
    },
  );

  it('configures every state but AM and MA, in both environments', () => {
    for (const uf of Object.keys(UF_TABLE))
      for (const tpAmb of [1, 2] as const)
        expect([uf, nfceSupported(uf, tpAmb)]).toEqual([
          uf,
          !['AM', 'MA'].includes(uf),
        ]);
    for (const production of [true, false])
      for (const uf of ['AM', 'MA'])
        expect(supportedAuthorities({ production })).not.toContainEqual(
          expect.objectContaining({ uf, model: 65 }),
        );
  });

  it('SP has its two URLs in both environments', () => {
    expect(nfceUrlsFor('SP', 2).qrCode).toBe(
      'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
    );
    expect(nfceUrlsFor('SP', 1).qrCode).toBe(
      'https://www.nfce.fazenda.sp.gov.br/qrcode',
    );
    expect(nfceUrlsFor('SP', 2).urlChave).toBe(
      'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
    );
    expect(nfceUrlsFor('SP', 1).urlChave).toBe(
      'https://www.nfce.fazenda.sp.gov.br/consulta',
    );
  });

  it('every configured UF has all six model 65 services in both environments', () => {
    const ufs = Object.keys(NFCE_URLS) as Uf[];
    expect(ufs.length).toBeGreaterThan(0);
    for (const uf of ufs)
      for (const tpAmb of [1, 2] as const) {
        const rows = ENDPOINTS_65.filter(
          (row) =>
            row.authority === UF_TABLE[uf].authorizer65 && row.tpAmb === tpAmb,
        );
        expect(new Set(rows.map((row) => row.service)).size).toBe(6);
        expect(() => nfceUrlsFor(uf, tpAmb)).not.toThrow();
      }
  });

  it('urlChave fits the XSD (21 to 85) and every host is a .gov.br one', () => {
    for (const byEnv of Object.values(NFCE_URLS))
      for (const urls of Object.values(byEnv)) {
        expect(urls.urlChave.length).toBeGreaterThanOrEqual(21);
        expect(urls.urlChave.length).toBeLessThanOrEqual(85);
        // The v3 online pattern of `infNFeSupl/qrCode` in the XSD, with an example `?p=`.
        expect(
          `${urls.qrCode}?p=${'1'.repeat(34)}1${'1'.repeat(9)}|3|2`,
        ).toMatch(
          /^((HTTPS?|https?):\/\/.*\?p=([0-9]{6}[0-9A-Z]{12}[0-9]{16}(1|3|4)[0-9]{9})\|[3]\|[1-2])$/,
        );
        const chave = /^https?:/.test(urls.urlChave)
          ? urls.urlChave
          : `http://${urls.urlChave}`;
        for (const text of [urls.qrCode, chave]) {
          const host = new URL(text).hostname;
          // RR homologation is published as a bare IP address.
          if (host !== '200.174.88.103')
            expect(host.endsWith('.gov.br')).toBe(true);
          expect(text.includes('?')).toBe(false);
        }
      }
  });

  it('a UF without a line fails', () => {
    for (const uf of ['AM', 'MA'] as const)
      for (const tpAmb of [1, 2] as const)
        expect(() => nfceUrlsFor(uf, tpAmb)).toThrow(
          AuthorityNotConfiguredError,
        );
  });
});
