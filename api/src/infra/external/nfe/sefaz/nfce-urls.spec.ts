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

  it('does not enable another UF just because it shares the SVRS authorizer', () => {
    expect(UF_TABLE.RJ.authorizer65).toBe(UF_TABLE.AC.authorizer65);
    for (const tpAmb of [1, 2] as const) {
      expect(nfceSupported('RJ', tpAmb)).toBe(true);
      expect(nfceSupported('AC', tpAmb)).toBe(false);
    }
    expect(supportedAuthorities({ production: false })).toContainEqual({
      uf: 'RJ',
      model: 65,
      tpAmb: 2,
    });
    expect(supportedAuthorities({ production: true })).toContainEqual({
      uf: 'RJ',
      model: 65,
      tpAmb: 1,
    });
    expect(supportedAuthorities({ production: true })).not.toContainEqual(
      expect.objectContaining({ uf: 'AC', model: 65 }),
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
        expect(urls.qrCode).toMatch(/^https?:\/\//);
        const chave = /^https?:/.test(urls.urlChave)
          ? urls.urlChave
          : `http://${urls.urlChave}`;
        for (const text of [urls.qrCode, chave]) {
          expect(new URL(text).hostname.endsWith('.gov.br')).toBe(true);
          expect(text.includes('?')).toBe(false);
        }
      }
  });

  it('a UF without a line fails', () => {
    expect(() => nfceUrlsFor('AC', 2)).toThrow(AuthorityNotConfiguredError);
  });
});
