import file from "@/lib/docs/data/nfse-municipios.json";
import { parseMunicipalities, type MunicipalityData } from "@/lib/nfse-municipalities";

const fileData = file as unknown as MunicipalityData;

/** The panel changes at most daily. */
export const MUNICIPALITIES_REVALIDATE = 3600;

/**
 * Server only. The list from `GET /v1/public/nfse-municipalities` (refreshed daily by the API from the
 * Receita's panel), cached. Never throws: the file of the repository answers when the API does not,
 * when its list is invalid or incomplete, or when it is older than the file.
 */
export async function fetchMunicipalities(revalidate = MUNICIPALITIES_REVALIDATE): Promise<MunicipalityData> {
  const configured = process.env.API_BASE_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:3000" : undefined);
  if (!configured) return fileData;
  try {
    const response = await fetch(new URL("/v1/public/nfse-municipalities", configured), {
      headers: { accept: "application/json" },
      next: { revalidate },
      signal: AbortSignal.timeout(3_000),
    } as RequestInit);
    if (!response.ok) return fileData;
    const data = parseMunicipalities(await response.json());
    if (!data || data.rows.length !== fileData.rows.length || data.source.date < fileData.source.date) return fileData;
    return data;
  } catch {
    return fileData;
  }
}
