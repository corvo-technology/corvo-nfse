import type { Uf } from '@/modules/fiscal-core/domain/ports/authority.port';
import { AuthorityNotConfiguredError } from './endpoints';

/** The two URLs a NFC-e carries in `infNFeSupl` (and prints in the DANFCE). */
export interface NfceUrls {
  /** Base of the QR Code; the query (`?p=...`) is appended by the QR builder. */
  qrCode: string;
  /** `urlChave`: consultation by access key, 21 to 85 characters (XSD). */
  urlChave: string;
}

/**
 * Per UF and `tpAmb`. A UF enters only with an official source, next to its row in `ENDPOINTS_65`.
 *
 * SP:
 * - `qrCode` (both environments) and the production `urlChave`: ENCAT, "URL por UF utilizada QR
 *   code" (http://nfce.encat.org/desenvolvedor/qrcode/, read on 2026-11-26) [verificado].
 * - Homologation `urlChave`: ENCAT lists
 *   `https://www.homologacao.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx`,
 *   which has 94 characters and breaks the XSD limit of 85 for `urlChave`. The short `/consulta`
 *   address below is the alternative [não verificado: confirm in the SP homologation roteiro].
 * GO: QR Code URLs published by SEFAZ-GO (read 2026-12-03):
 * https://goias.gov.br/economia/sefaz-disponibiliza-consulta-da-nota-fiscal-eletronica-do-consumidor-por-qr-code/
 * `urlChave` is the state's public consultation entry point (HTTPS redirects to nfeweb.sefaz.go.gov.br).
 * Homologation uses the separate homolog QR host. Opening a URL does not prove QR v3 issuance;
 * the GO runbook records what must still be validated with a credentialed issuer.
 * RJ: SEFAZ-RJ, indexed manual NFC-e (29/04/2025), sections 2.5 and 2.6:
 * https://portal.fazenda.rj.gov.br/dfe/wp-content/uploads/sites/17/2023/01/DF-e_NFC-e.pdf
 * Same consultation URLs in both environments; tpAmb travels in the QR payload.
 * Rechecked 2026-12-16: the official PDF returns an IP-block notice; a reported July 2026
 * revision could not be read, so its date and contents are not asserted here.
 * QR v3 acceptance still requires the RJ homologation runbook.
 */
export const NFCE_URLS: Partial<Record<Uf, Record<1 | 2, NfceUrls>>> = {
  GO: {
    2: {
      qrCode: 'https://homolog.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe',
      urlChave: 'https://www.sefaz.go.gov.br/nfce/consulta',
    },
    1: {
      qrCode: 'https://nfe.sefaz.go.gov.br/nfeweb/sites/nfce/danfeNFCe',
      urlChave: 'https://www.sefaz.go.gov.br/nfce/consulta',
    },
  },
  RJ: {
    2: {
      qrCode: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode',
      urlChave: 'https://www.fazenda.rj.gov.br/nfce/consulta',
    },
    1: {
      qrCode: 'https://consultadfe.fazenda.rj.gov.br/consultaNFCe/QRCode',
      urlChave: 'https://www.fazenda.rj.gov.br/nfce/consulta',
    },
  },
  SP: {
    2: {
      qrCode: 'https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode',
      urlChave: 'https://www.homologacao.nfce.fazenda.sp.gov.br/consulta',
    },
    1: {
      qrCode: 'https://www.nfce.fazenda.sp.gov.br/qrcode',
      urlChave:
        'https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx',
    },
  },
};

/** Throws `AuthorityNotConfiguredError` for a UF without a line (it cannot emit a NFC-e). */
export function nfceUrlsFor(uf: Uf, tpAmb: 1 | 2): NfceUrls {
  const found = NFCE_URLS[uf]?.[tpAmb];
  if (!found) throw new AuthorityNotConfiguredError(uf, 'NfceUrls', tpAmb);
  return found;
}
