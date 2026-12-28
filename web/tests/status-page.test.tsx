// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Suspense } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import StatusPage, { generateMetadata } from "@/app/[locale]/status/page";

const EXPECTED = {
  pt: {
    services: ["API", "Painel", "Emissão de notas", "Webhooks", "Login"],
    lead: "Estes são os serviços da Corvo. Esta página ainda não mostra medições ao vivo.",
    section: "Serviços",
    back: "Voltar para o início",
  },
  en: {
    services: ["API", "Dashboard", "Invoice issuing", "Webhooks", "Sign-in"],
    lead: "These are Corvo's services. This page does not show live measurements yet.",
    section: "Services",
    back: "Back to home",
  },
} as const;

afterEach(cleanup);

describe.each(["pt", "en"] as const)("/%s/status", (locale) => {
  const expected = EXPECTED[locale];

  it("shows the services in the page language, with no incident, percentage or live state", async () => {
    const params = Promise.resolve({ locale });
    const view = await act(async () =>
      render(
        <Suspense>
          <StatusPage params={params} />
        </Suspense>,
      ),
    );

    expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Status");
    expect(view.getByText(expected.lead)).toBeTruthy();
    for (const name of [expected.section, ...expected.services]) expect(view.getByText(name)).toBeTruthy();
    expect(view.getByRole("link", { name: expected.back }).getAttribute("href")).toBe(`/${locale}`);
    // The only heading is the page title: there is no incident section.
    expect(view.getAllByRole("heading")).toHaveLength(1);
    const text = view.container.textContent ?? "";
    expect(text).not.toMatch(/incident|incidente|resolved|resolvido|Embedded Signup/i);
    expect(text).not.toMatch(/\d+([.,]\d+)?\s*%/);
    expect(text).not.toMatch(/uptime|operational|operacional/i);
  });

  it("describes what the page shows, within the search result limits", async () => {
    const { description } = await generateMetadata({ params: Promise.resolve({ locale }) });
    expect(description?.length).toBeGreaterThanOrEqual(120);
    expect(description?.length).toBeLessThanOrEqual(160);
    expect(description).not.toMatch(/incident|incidente|histor|histór/i);
    // Written to size: nothing appended and nothing cut by fitDescription.
    expect(description).toMatch(/(ao vivo|measurements yet)\.$/);
  });
});

describe("/status source", () => {
  it("has no percentage", () => {
    const source = readFileSync(join(__dirname, "..", "app", "[locale]", "status", "page.tsx"), "utf8");
    expect(source).not.toMatch(/\d%/);
  });
});
