// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it } from "vitest";
import { NotesBalance } from "@/components/dashboard/notes-balance";
import type { BillingPlan } from "@/lib/types";
import pt from "@/messages/pt.json";

const usage = (patch: Partial<BillingPlan["usage"]> = {}, blocked = false) =>
  ({
    slug: "free",
    name: "Sem plano",
    monthlyPriceCents: 0,
    subscription: { status: "none", paidUntil: null, cancelAtPeriodEnd: false, scheduledPlan: null, blocked, pixSubscription: false },
    usage: { creditsUsed: 0, creditsReserved: 0, creditsRemaining: 0, monthlyAllowance: 0, dailyUsage: 0, dailyLimit: null, activeCompanies: 0, maxActiveCompanies: 999999, periodStart: "", periodEnd: "", avulsoBalance: 0, ...patch },
  }) as BillingPlan;

const renderIt = (plan: BillingPlan) =>
  render(
    <NextIntlClientProvider locale="pt" messages={pt}>
      <NotesBalance plan={plan} />
    </NextIntlClientProvider>
  );

describe("NotesBalance", () => {
  afterEach(cleanup);

  it("no plan: shows the avulso balance as what can be issued, never 0/0", () => {
    renderIt(usage({ avulsoBalance: 21 }));
    expect(screen.getByTestId("notes-available").textContent).toBe("21");
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(document.body.textContent).not.toContain("0/0");
    expect(screen.getByText(/suas avulsas: você tem 21/)).toBeTruthy();
  });

  const quota = (included: number | null, used: number) => ({ included, used, reserved: 0, remaining: included === null ? null : included - used, unlimited: included === null });

  it("with a plan: one line and bar for each type, and what the avulsas do", () => {
    renderIt(usage({ monthlyAllowance: 250, creditsUsed: 82, creditsRemaining: 168, avulsoBalance: 12, services: quota(250, 82), products: quota(2000, 1340), packRemaining: 7 }));
    expect(screen.getByRole("progressbar", { name: "Notas de serviço: 82 de 250" })).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: "NF-e e cupons: 1.340 de 2.000" })).toBeTruthy();
    expect(screen.getByText("Se uma cota acabar, a Corvo usa suas avulsas: você tem 12.")).toBeTruthy();
    expect(screen.getByTestId("pack-line").textContent).toBe("Restam 7 notas de produto no pacote aberto.");
  });

  it("an unlimited plan: how many were issued, no bar, and the avulsas are kept", () => {
    renderIt(usage({ monthlyAllowance: 999999, avulsoBalance: 4, unlimited: true, services: quota(null, 60), products: quota(null, 1800), emitted: 1860 }));
    expect(screen.getByText("1.860 emitidas")).toBeTruthy();
    expect(screen.getByText("Ilimitado no seu plano")).toBeTruthy();
    expect(screen.getByText("Suas avulsas ficam guardadas: o plano não gasta nenhuma.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(document.body.textContent).not.toContain("999999");
  });

  it("a lapsed plan (blocked) does not count its leftover notes", () => {
    renderIt(usage({ monthlyAllowance: 100, creditsUsed: 40, creditsRemaining: 60, avulsoBalance: 5 }, true));
    expect(screen.getByTestId("notes-available").textContent).toBe("5");
  });

  it("nothing left: says so and points to buying notes", () => {
    renderIt(usage());
    expect(screen.getByTestId("notes-available").textContent).toBe("0");
    expect(screen.getByRole("link", { name: /Comprar notas/ }).getAttribute("href")).toBe("/app/billing");
  });
});
