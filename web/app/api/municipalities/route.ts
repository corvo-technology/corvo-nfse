import { fetchMunicipalities } from "@/lib/nfse-municipalities-server";

export const dynamic = "force-static";
export const revalidate = 3600;

/** The municipality list in use, for the search and the company notice. The browser never calls the Receita. */
export async function GET() {
  return Response.json(await fetchMunicipalities(), { headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600" } });
}
