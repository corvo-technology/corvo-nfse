// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InvoiceDetailPage from "@/app/(dashboard)/app/invoices/[id]/page";
import type { Invoice, InvoiceStatus } from "@/lib/types";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ get: vi.fn(), issue: true }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "inv-1" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: (permission: string) => permission !== "nfse.invoices.issue" || mocks.issue }) }));
vi.mock("@/lib/api", () => ({
  invoices: { get: mocks.get, events: vi.fn() },
  companies: { get: async () => ({ legalName: "Example LTDA", tradeName: "Example Studio" }) },
  webhooks: { deliveries: async () => ({ items: [], hasMore: false, nextCursor: null }) },
  collectAll: async () => [],
}));

const t = messages.InvoiceDetail;
const tv = messages.InvoiceView;
beforeEach(() => { mocks.issue = true; });
afterEach(() => { cleanup(); mocks.get.mockReset(); });

const open = async (status: InvoiceStatus, over: Partial<Invoice> = {}) => {
  mocks.get.mockResolvedValue({
    id: "inv-1", companyId: "company-1", status, amount: 1000, nfseNumber: 109, customerName: "Example Bakery", customerTaxId: "14780306000112", externalId: null,
    customerSnapshot: { name: "Example Bakery", email: "bakery@example.test" }, competenceDate: "2026-10-19T00:00:00.000Z",
    serviceDescription: "Consulting", serviceSnapshot: { code: "100901", municipalityCode: "3550308" },
    authorizedAt: status === "authorized" || status === "cancelled" || status === "cancelling" ? "2026-10-19T12:00:00.000Z" : null, ...over,
  });
  render(<NextIntlClientProvider locale="en" messages={messages}><InvoiceDetailPage /></NextIntlClientProvider>);
  await screen.findByText(t.service);
};
const card = () => screen.getByRole("heading", { level: 1 }).closest("section")!;
const has = (role: "button" | "link", name: string) => Boolean(screen.queryByRole(role, { name }));
const actions = () => ({
  pdf: has("button", tv.downloadPdf), again: has("link", tv.again), fix: has("link", tv.fix), resend: has("button", t.resend.open),
  substitute: has("button", t.substitute.open), cancel: has("button", t.cancel.open),
});
const NONE = { pdf: false, again: false, fix: false, resend: false, substitute: false, cancel: false };

describe("invoice view by status, for someone who can issue", () => {
  it.each<[InvoiceStatus, string, string, Partial<typeof NONE>]>([
    ["authorized", "Invoice 109 authorized", "ok", { pdf: true, again: true, resend: true, substitute: true, cancel: true }],
    ["rejected", "Invoice 109 rejected", "refused", { fix: true }],
    ["failed", "Invoice 109 could not be issued", "refused", { fix: true }],
    ["queued", "Invoice 109 in the queue", "neutral", { again: true, cancel: true }],
    ["processing", "Issuing invoice 109", "neutral", { again: true, cancel: true }],
    ["retry_pending", "Invoice 109 waiting for another try", "neutral", { again: true }],
    ["reconciliation_required", "Checking invoice 109", "neutral", { again: true }],
    ["manual_review", "Invoice 109 under review", "neutral", { again: true }],
    ["cancelling", "Cancelling invoice 109", "neutral", { pdf: true, again: true }],
    ["cancelled", "Invoice 109 cancelled", "neutral", { pdf: true, again: true }],
  ])("%s", async (status, title, tone, expected) => {
    await open(status);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
    expect(card().getAttribute("data-tone")).toBe(tone);
    if (status !== "authorized") expect(card().textContent).toContain(t.timeline[status]);
    expect(actions()).toEqual({ ...NONE, ...expected });
    expect(screen.queryByRole("heading", { name: tv.wrong }) !== null).toBe(Boolean(expected.cancel));
    expect(screen.getByRole("link", { name: tv.back }).getAttribute("href")).toBe("/app/invoices");
  });

  it("says when it is scheduled", async () => {
    await open("queued", { scheduledFor: "2099-01-05T12:00:00.000Z" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Invoice 109 scheduled");
    expect(within(card()).getByRole("status").textContent).toContain("2099");
  });
});

describe("invoice view without the permission to issue", () => {
  it.each<InvoiceStatus>(["authorized", "rejected", "queued"])("offers no action that changes a %s invoice", async (status) => {
    mocks.issue = false;
    await open(status);
    expect(actions()).toEqual({ ...NONE, pdf: status === "authorized" });
    expect(screen.queryByRole("heading", { name: tv.wrong })).toBeNull();
  });
});

describe("invoice view e-mail sentence", () => {
  it("only says the files were sent when the API reports it", async () => {
    await open("authorized", { lastEmailStatus: "sent" });
    expect(card().textContent).toContain(`Example Bakery. ${tv.mail.sent}`);
  });
  it.each([[null, null], ["queued", tv.mail.queued], ["failed", tv.mail.failed]] as const)("with e-mail status %s", async (status, sentence) => {
    await open("authorized", { lastEmailStatus: status });
    expect(card().textContent).not.toContain(tv.mail.sent);
    if (sentence) expect(card().textContent).toContain(sentence);
  });
});

describe("invoice view data", () => {
  it("names the issuer and the city, and keeps the history closed", async () => {
    await open("authorized", { externalId: "order-1" });
    expect(await screen.findByText("Example Studio")).toBeTruthy();
    expect(await screen.findByText("São Paulo - SP")).toBeTruthy();
    expect(screen.getByText("order-1")).toBeTruthy();
    expect((screen.getByText(tv.history).closest("details") as HTMLDetailsElement).open).toBe(false);
  });
});
