import type { Uf } from '@/modules/fiscal-core/domain/ports/authority.port';
import { AuthorityNotConfiguredError } from './endpoints';

/** The two URLs a NFC-e carries in `infNFeSupl` (and prints in the DANFCE). */
export interface NfceUrls {
  /** Base of the QR Code; the query (`?p=...`) is appended by the QR builder. */
  qrCode: string;
  /** `urlChave`: consultation by access key, 21 to 85 characters (XSD). May have no scheme. */
  urlChave: string;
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
 * A registered address does not prove that a note is authorized: the state runbooks record what
 * still has to be validated with a credentialed issuer.
 */
export const NFCE_URLS: Partial<Record<Uf, Record<1 | 2, NfceUrls>>> = {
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
};

/** Throws `AuthorityNotConfiguredError` for a UF without a line (it cannot emit a NFC-e). */
export function nfceUrlsFor(uf: Uf, tpAmb: 1 | 2): NfceUrls {
  const found = NFCE_URLS[uf]?.[tpAmb];
  if (!found) throw new AuthorityNotConfiguredError(uf, 'NfceUrls', tpAmb);
  return found;
}
