import type { Uf } from '@/modules/fiscal-core/domain/ports/authority.port';
import { AuthorityNotConfiguredError } from './endpoints';

/** The two URLs a NFC-e carries in `infNFeSupl` (and prints in the DANFCE). */
export interface NfceUrls {
  /** Base of the QR Code; the query (`?p=...`) is appended by the QR builder. */
  qrCode: string;
  /** `urlChave`: consultation by access key, 21 to 85 characters (XSD). May have no scheme. */
  urlChave: string;
}

/** Production and homologation; one `urlChave` when both environments publish the same. */
function urls(
  qrProduction: string,
  qrHomologation: string,
  chaveProduction: string,
  chaveHomologation = chaveProduction,
): Record<1 | 2, NfceUrls> {
  return {
    1: { qrCode: qrProduction, urlChave: chaveProduction },
    2: { qrCode: qrHomologation, urlChave: chaveHomologation },
  };
}

/**
 * Per UF and `tpAmb`. A UF enters only with an official source, next to its row in `ENDPOINTS_65`.
 *
 * The SEFAZ compares both texts with the ones it has registered and rejects a difference (e.g.
 * rejection 395), so they are copied as published: `http` stays `http` and a `urlChave` listed
 * without a scheme is stored without one. A screen that makes it a link adds the scheme there,
 * never in the XML.
 *
 * Sources (read on 2026-12-26):
 * - `qrCode`: ENCAT, https://nfce.encat.org/desenvolvedor/qrcode/
 * - `urlChave`: ENCAT, https://nfce.encat.org/consulte-sua-nota-qr-code-versao-2-0/
 *
 * SP homologation: the other address ENCAT has for it (`/NFCeConsultaPublica/...`) has 94
 * characters and breaks the XSD limit of 85 for `urlChave`; `/consulta` is the listed one that fits.
 * GO: the hosts `nfe.sefaz.go.gov.br` and `homolog.sefaz.go.gov.br` of the QR Code were valid until
 * 2025-08-30 and 2025-06-30. The web services (`ENDPOINTS_65`) did not move.
 * RJ: same consultation URLs in both environments; tpAmb travels in the QR payload.
 *
 * RR homologation: the source lists a bare IP address over plain HTTP; copied as published.
 *
 * Left out, so they answer `UF_NOT_ENABLED`: AM and MA. ENCAT lists their QR Code address without
 * `http://` or `https://`, so the scheme the SEFAZ expects is not confirmed (and the MA
 * homologation address has a typo in the list).
 *
 * A registered address does not prove that a note is authorized: only the addresses are sourced
 * here. None of the states added on 2026-12-26 was homologated by us; the runbooks record what
 * still has to be validated with a credentialed issuer.
 */
export const NFCE_URLS: Partial<Record<Uf, Record<1 | 2, NfceUrls>>> = {
  AC: urls(
    'http://www.sefaznet.ac.gov.br/nfce/qrcode',
    'http://www.hml.sefaznet.ac.gov.br/nfce/qrcode',
    'www.sefaznet.ac.gov.br/nfce/consulta',
  ),
  AL: urls(
    'http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp',
    'http://nfce.sefaz.al.gov.br/QRCode/consultarNFCe.jsp',
    'www.sefaz.al.gov.br/nfce/consulta',
  ),
  AP: urls(
    'https://www.sefaz.ap.gov.br/nfce/nfcep.php',
    'https://www.sefaz.ap.gov.br/nfcehml/nfce.php',
    'www.sefaz.ap.gov.br/nfce/consulta',
  ),
  BA: urls(
    'http://nfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx',
    'http://hnfe.sefaz.ba.gov.br/servicos/nfce/qrcode.aspx',
    'www.sefaz.ba.gov.br/nfce/consulta',
    'http://hinternet.sefaz.ba.gov.br/nfce/consulta',
  ),
  CE: urls(
    'http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html',
    'http://nfceh.sefaz.ce.gov.br/pages/ShowNFCe.html',
    'www.sefaz.ce.gov.br/nfce/consulta',
  ),
  DF: urls(
    'http://www.fazenda.df.gov.br/nfce/qrcode',
    'http://www.fazenda.df.gov.br/nfce/qrcode',
    'www.fazenda.df.gov.br/nfce/consulta',
  ),
  ES: urls(
    'http://app.sefaz.es.gov.br/ConsultaNFCe/',
    'http://homologacao.sefaz.es.gov.br/ConsultaNFCe/',
    'www.sefaz.es.gov.br/nfce/consulta',
  ),
  GO: {
    2: {
      qrCode:
        'https://nfewebhomolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe',
      urlChave: 'www.sefaz.go.gov.br/nfce/consulta',
    },
    1: {
      qrCode: 'https://nfeweb.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe',
      urlChave: 'www.sefaz.go.gov.br/nfce/consulta',
    },
  },
  MG: urls(
    'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml',
    'https://portalsped.fazenda.mg.gov.br/portalnfce/sistema/qrcode.xhtml',
    'http://nfce.fazenda.mg.gov.br/portalnfce',
    'http://hnfce.fazenda.mg.gov.br/portalnfce/',
  ),
  MS: urls(
    'http://www.dfe.ms.gov.br/nfce/qrcode',
    'http://www.dfe.ms.gov.br/nfce/qrcode',
    'www.dfe.ms.gov.br/nfce/consulta',
  ),
  MT: urls(
    'http://www.sefaz.mt.gov.br/nfce/consultanfce',
    'http://homologacao.sefaz.mt.gov.br/nfce/consultanfce',
    'http://www.sefaz.mt.gov.br/nfce/consultanfce',
    'http://homologacao.sefaz.mt.gov.br/nfce/consultanfce',
  ),
  PA: urls(
    'https://appnfc.sefa.pa.gov.br/portal/view/consultas/nfce/nfceForm.seam',
    'https://appnfc.sefa.pa.gov.br/portal-homologacao/view/consultas/nfce/nfceForm.seam',
    'www.sefa.pa.gov.br/nfce/consulta',
  ),
  PB: urls(
    'http://www.sefaz.pb.gov.br/nfce',
    'http://www.sefaz.pb.gov.br/nfcehom',
    'www.sefaz.pb.gov.br/nfce/consulta',
    'www.sefaz.pb.gov.br/nfcehom',
  ),
  PE: urls(
    'http://nfce.sefaz.pe.gov.br/nfce/consulta',
    'http://nfcehomolog.sefaz.pe.gov.br/nfce/consulta',
    'nfce.sefaz.pe.gov.br/nfce/consulta',
  ),
  PI: urls(
    'http://www.sefaz.pi.gov.br/nfce/qrcode',
    'http://www.sefaz.pi.gov.br/nfce/qrcode',
    'www.sefaz.pi.gov.br/nfce/consulta',
  ),
  PR: urls(
    'http://www.fazenda.pr.gov.br/nfce/qrcode',
    'http://www.fazenda.pr.gov.br/nfce/qrcode',
    'http://www.fazenda.pr.gov.br/nfce/consulta',
  ),
  RJ: {
    2: {
      qrCode: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode',
      urlChave: 'www.fazenda.rj.gov.br/nfce/consulta',
    },
    1: {
      qrCode: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode',
      urlChave: 'www.fazenda.rj.gov.br/nfce/consulta',
    },
  },
  RN: urls(
    'https://nfce.sefaz.rn.gov.br/consultarNFCe.aspx',
    'https://hom.nfce.sefaz.rn.gov.br/consultarNFCe.aspx',
    'www.set.rn.gov.br/nfce/consulta',
  ),
  RO: urls(
    'http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp',
    'http://www.nfce.sefin.ro.gov.br/consultanfce/consulta.jsp',
    'www.sefin.ro.gov.br/nfce/consulta',
  ),
  RR: urls(
    'https://www.sefaz.rr.gov.br/nfce/servlet/qrcode',
    'http://200.174.88.103:8080/nfce/servlet/qrcode',
    'www.sefaz.rr.gov.br/nfce/consulta',
  ),
  RS: urls(
    'https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx',
    'https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx',
    'www.sefaz.rs.gov.br/nfce/consulta',
  ),
  SC: urls(
    'https://sat.sef.sc.gov.br/nfce/consulta',
    'https://hom.sat.sef.sc.gov.br/nfce/consulta',
    'https://sat.sef.sc.gov.br/nfce/consulta',
    'https://hom.sat.sef.sc.gov.br/nfce/consulta',
  ),
  SE: urls(
    'http://www.nfce.se.gov.br/nfce/qrcode',
    'http://www.hom.nfe.se.gov.br/nfce/qrcode',
    'http://www.nfce.se.gov.br/nfce/consulta',
    'http://www.hom.nfe.se.gov.br/nfce/consulta',
  ),
  SP: {
    2: {
      qrCode: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
      urlChave: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
    },
    1: {
      qrCode: 'https://www.nfce.fazenda.sp.gov.br/qrcode',
      urlChave: 'https://www.nfce.fazenda.sp.gov.br/consulta',
    },
  },
  TO: urls(
    'http://www.sefaz.to.gov.br/nfce/qrcode',
    'http://homologacao.sefaz.to.gov.br/nfce/qrcode',
    'www.sefaz.to.gov.br/nfce/consulta',
    'http://homologacao.sefaz.to.gov.br/nfce/consulta.jsf',
  ),
};

/** Throws `AuthorityNotConfiguredError` for a UF without a line (it cannot emit a NFC-e). */
export function nfceUrlsFor(uf: Uf, tpAmb: 1 | 2): NfceUrls {
  const found = NFCE_URLS[uf]?.[tpAmb];
  if (!found) throw new AuthorityNotConfiguredError(uf, 'NfceUrls', tpAmb);
  return found;
}
