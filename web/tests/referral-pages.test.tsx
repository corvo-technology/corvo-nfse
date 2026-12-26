// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReferralsPage from "@/app/(dashboard)/app/admin/referrals/page";
import ReferralsPage from "@/app/(dashboard)/app/referrals/page";
import pt from "@/messages/pt.json";

const admin = vi.hoisted(() => ({ payouts: vi.fn(), commissions: vi.fn(), markPaid: vi.fn(), reject: vi.fn(), cancelCommission: vi.fn(), revealPixKey: vi.fn() }));
const mine = vi.hoisted(() => ({ summary: vi.fn(), commissions: vi.fn(), payouts: vi.fn(), sendPixKeyCode: vi.fn(), requestPayout: vi.fn() }));
vi.mock("@/lib/referrals", async (original) => ({
  ...(await original<typeof import("@/lib/referrals")>()),
  referrals: mine,
  referralsAdmin: admin,
}));

const payout = { id: "p1", userId: "u1", name: "Rita Exemplo", email: "rita@example.com", payingReferrals: 0, amountCents: 3000, pixKeyMask: "•••• 4321", status: "requested", rejectReason: null, requestedAt: "2026-11-10T12:00:00Z", decidedAt: null };
const overview = {
  waitingCount: 1, waitingCents: 3000, paidThisMonthCents: 0, paidThisMonthCount: 0, pendingReleaseCents: 0, holdDays: 30,
  toPay: [{ ...payout, refundedAfterRequest: false, own: false, sharedDocument: true }],
  history: [{ ...payout, id: "p0", status: "paid", decidedAt: "2026-11-14T12:00:00Z" }],
};
const commission = (id: string, email: string) => ({ id, referrerEmail: "rita@example.com", referredEmail: email, kind: "renewal", method: "pix", paidAt: "2026-11-01T12:00:00Z", amountCents: 1000, reversedCents: 400, cancelReason: null });
const show = (node: React.ReactNode) => render(<NextIntlClientProvider locale="pt" messages={pt}>{node}</NextIntlClientProvider>);
const plain = (node: Element | null) => (node?.textContent ?? "").replace(/\u00a0/g, " ");

beforeEach(() => {
  vi.resetAllMocks();
  admin.payouts.mockResolvedValue(overview);
  admin.commissions.mockResolvedValue({ items: [commission("c1", "a@example.com")], hasMore: false, nextCursor: null });
});
afterEach(cleanup);

describe("admin payouts", () => {
  it("warns about a shared document, names the person on each button and keeps personal data out of analytics", async () => {
    show(<AdminReferralsPage />);
    await screen.findAllByRole("button", { name: "Recusar: Rita Exemplo" });
    expect(screen.getAllByText("Confira: um indicado tem o mesmo CPF/CNPJ de quem indicou.").length).toBeGreaterThan(0);
    expect(screen.getByText("Nenhum saque pago")).toBeTruthy();
    expect(screen.getByText("Comissões com menos de 30 dias")).toBeTruthy();
    expect(screen.getAllByText("14/11/2026").length).toBeGreaterThan(0);
    for (const text of ["Rita Exemplo", "•••• 4321", "a@example.com"])
      for (const node of screen.getAllByText(text)) expect(node.closest(".ph-no-capture")).not.toBeNull();
  });

  it("loads more commissions with the cursor", async () => {
    admin.commissions.mockImplementation(async (cursor?: string) =>
      cursor
        ? { items: [commission("c2", "b@example.com")], hasMore: false, nextCursor: null }
        : { items: [commission("c1", "a@example.com")], hasMore: true, nextCursor: "next" });
    show(<AdminReferralsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    await waitFor(() => expect(screen.getAllByText("b@example.com").length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Carregar mais" })).toBeNull();
  });

  it("shows the net commission, stays open while sending and offers to retry a failed refresh", async () => {
    let finish: () => void = () => {};
    admin.cancelCommission.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    show(<AdminReferralsPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Cancelar comissão: rita@example.com · a@example.com" }))[0]);
    const dialog = screen.getByRole("dialog");
    expect(plain(dialog)).toContain("R$ 6,00");
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Pix devolvido" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar comissão" }));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Fechar" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    admin.payouts.mockRejectedValue(new Error("down"));
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const retry = await screen.findByRole("button", { name: "Tentar de novo" });
    admin.payouts.mockResolvedValue(overview);
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull());
  });

  it("offers to retry when the first load fails", async () => {
    admin.payouts.mockRejectedValueOnce(new Error("down"));
    show(<AdminReferralsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));
    await screen.findAllByRole("button", { name: "Recusar: Rita Exemplo" });
  });
});

describe("my referrals", () => {
  beforeEach(() => {
    mine.summary.mockResolvedValue({
      rules: { enabled: false, firstPaymentPercent: 30, recurringPercent: 10, commissionMonths: 12, holdDays: 30, minPayoutCents: 2000, attributionDays: 30, termsVersion: "v" },
      participant: true, termsAccepted: true, code: null, pixKeyMask: "•••• 4321",
      balance: { availableCents: 3000, pendingCents: 0, paidCents: 3000, paidCount: 1, hasOpenPayout: false }, signups: 0, paying: 0,
    });
    mine.commissions.mockResolvedValue([]);
    mine.payouts.mockResolvedValue([{ ...payout, status: "paid", decidedAt: "2026-11-14T12:00:00Z" }]);
  });

  it("says zero in the plural, dates a paid payout and protects the key", async () => {
    show(<ReferralsPage />);
    expect(await screen.findByText("0 cadastros, 0 já pagaram")).toBeTruthy();
    expect(screen.getAllByText("Pago em 14/11").length).toBeGreaterThan(0);
    for (const node of screen.getAllByText("•••• 4321")) expect(node.closest(".ph-no-capture")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pedir saque" }));
    expect(screen.getByRole("dialog").querySelector("form")?.className).toContain("ph-no-capture");
  });
});
