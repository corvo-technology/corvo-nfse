// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DevelopersPage, MCP_COMMAND } from "@/components/developers/developers-page";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import { PLANS } from "@/lib/plans-catalog";
import { brl } from "@/lib/pricing-page";
import { SDKS } from "@/lib/sdks";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt/developers", useRouter: () => ({ push: vi.fn() }) }));

const wrap = (locale: "en" | "pt", nfe: "live" | "test" = "live") =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}>
      <ReferralProgramProvider enabled={false}>
        <DevelopersPage nfe={nfe} />
      </ReferralProgramProvider>
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

describe("developers page", () => {
  it.each(["pt", "en"] as const)("has one h1 and the sections in order, in %s", (locale) => {
    const { container } = wrap(locale);
    const copy = (locale === "pt" ? pt : en).SiteDevelopers;
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect([...container.querySelectorAll("main h2")].map((h2) => h2.textContent)).toEqual([
      copy.solved.title,
      copy.path.title,
      copy.agent.title,
      copy.host.title,
      copy.start.title,
      copy.closing.title,
    ]);
    expect(container.textContent).toContain(MCP_COMMAND);
  });

  it("shows the install line and the documented example of each language", () => {
    wrap("pt");
    const list = screen.getByRole("tablist", { name: "Linguagem do exemplo" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Node.js", "Python", "Go", "PHP"]);
    for (const [index, id] of ["node", "python", "go", "php"].entries()) {
      const sdk = SDKS.find((item) => item.id === id)!;
      fireEvent.click(tabs[index]);
      const panel = document.getElementById(tabs[index].getAttribute("aria-controls")!)!;
      expect(panel.style.visibility).toBe("");
      expect(panel.textContent).toContain(sdk.install);
      expect(panel.querySelector("code")!.textContent).toBe(sdk.snippet);
      for (const value of ["11222333000181", "Consultoria", "450", "2026-12-22", "order-42"]) expect(sdk.snippet).toContain(value);
    }
  });

  it("takes the price from the plan catalog", () => {
    const { container } = wrap("pt");
    expect(container.textContent).toContain(`A partir de ${brl(Math.min(...PLANS.map((plan) => plan.monthlyCents)))} por mês.`);
    expect(JSON.stringify([pt.SiteDevelopers, en.SiteDevelopers])).not.toMatch(/59[.,]90/);
  });

  it("says when NF-e and NFC-e are only in test", () => {
    expect(wrap("pt", "test").container.textContent).toContain("Nesta instalação, NF-e e NFC-e estão só em teste.");
    cleanup();
    expect(wrap("pt").container.textContent).not.toContain("Nesta instalação");
  });
});
