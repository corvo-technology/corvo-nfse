// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { municipalitiesPage } from "@/lib/docs/municipalities-page";
import file from "@/lib/docs/data/nfse-municipios.json";
import { loadMunicipalities, parseMunicipalities, type MunicipalityData, type MunicipalityRow } from "@/lib/nfse-municipalities";
import { fetchMunicipalities } from "@/lib/nfse-municipalities-server";
import { buildLlmsFull, buildLlmsTxt } from "@/lib/llms";
import { siteFaqMarkdown } from "@/lib/site-faq";

const bundled = file as unknown as MunicipalityData;

/** A newer list from the API: one municipality changed status, so the totals differ from the file. */
function fromApi(date = "2027-02-10"): MunicipalityData {
  const rows = bundled.rows.map((row) => [...row] as unknown as [number, string, string, 0 | 1 | 2, string]);
  const i = rows.findIndex((row) => row[3] === 1);
  rows[i][3] = 2;
  return {
    source: { ...bundled.source, date },
    counts: { ...bundled.counts, emissorNacional: bundled.counts.emissorNacional + 1, ambienteNacional: bundled.counts.ambienteNacional - 1 },
    rows: rows as MunicipalityRow[],
  };
}

const answer = (body: unknown, status = 200) => vi.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.restoreAllMocks());

describe("parseMunicipalities", () => {
  it("accepts the repository file and a newer list", () => {
    expect(parseMunicipalities(bundled)).toBe(bundled);
    expect(parseMunicipalities(fromApi())).not.toBeNull();
  });

  const broken: [string, (data: MunicipalityData) => unknown][] = [
    ["nothing", () => null],
    ["an empty list", (d) => ({ ...d, rows: [] })],
    ["totals that do not match", (d) => ({ ...d, counts: bundled.counts })],
    ["a row with an unknown status", (d) => ({ ...d, rows: [[1, "X", "SP", 3, ""], ...d.rows.slice(1)] })],
    ["a repeated code", (d) => ({ ...d, rows: [d.rows[1], ...d.rows.slice(1)] })],
    ["a link outside the government", (d) => ({ ...d, source: { ...d.source, url: "javascript:alert(1)" } })],
    ["no date", (d) => ({ ...d, source: { ...d.source, date: "" } })],
  ];
  it.each(broken)("refuses %s", (_, make) => {
    expect(parseMunicipalities(make(fromApi()))).toBeNull();
  });
});

describe("fetchMunicipalities (server)", () => {
  it("uses the list of the API, cached", async () => {
    const fetch = answer(fromApi());
    await expect(fetchMunicipalities()).resolves.toEqual(fromApi());
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toMatch(/\/v1\/public\/nfse-municipalities$/);
    expect(init).toMatchObject({ next: { revalidate: 3600 } });
  });

  it("falls back to the file with the API down", async () => {
    vi.spyOn(global, "fetch").mockRejectedValue(new Error("ECONNREFUSED"));
    await expect(fetchMunicipalities()).resolves.toBe(bundled);
  });

  it.each<[string, unknown, number]>([
    ["no list yet (404)", { error: {} }, 404],
    ["an invalid list", { ...fromApi(), rows: [] }, 200],
    ["a list older than the file", fromApi("2020-01-01"), 200],
  ])("falls back to the file with %s", async (_, body, status) => {
    answer(body, status);
    await expect(fetchMunicipalities()).resolves.toBe(bundled);
  });
});

describe("loadMunicipalities (browser)", () => {
  it("reads the site's own route, never the Receita", async () => {
    const fetch = answer(fromApi());
    await expect(loadMunicipalities()).resolves.toEqual(fromApi());
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/municipalities"]);
  });

  it.each([
    ["an invalid answer", { rows: [] }, 200],
    ["an error", {}, 500],
  ])("falls back to the file on %s", async (_, body, status) => {
    answer(body, status);
    await expect(loadMunicipalities()).resolves.toEqual(bundled);
  });
});

describe("the pages with the list of the API", () => {
  const list = fromApi();
  const total = new Intl.NumberFormat("pt-BR").format(list.counts.emissorNacional);

  it("show its totals and date on the docs page", () => {
    const text = JSON.stringify(municipalitiesPage("pt", list));
    expect(text).toContain(total);
    expect(text).toContain("10 de fevereiro de 2027");
  });

  it("show them in the FAQ and in llms.txt and llms-full.txt", () => {
    for (const text of [siteFaqMarkdown("pt", false, list), buildLlmsTxt("pt", null, false, false, list), buildLlmsFull("pt", list)]) {
      expect(text).toContain(total);
      expect(text).toContain("10/02/2027");
    }
  });
});
