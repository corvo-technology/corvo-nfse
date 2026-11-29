// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebhooksPage from "@/app/(dashboard)/app/webhooks/page";
import { WEBHOOK_EVENT_OPTIONS } from "@/lib/types";
import en from "@/messages/en.json";

const mocks = vi.hoisted(() => ({ deliveries: vi.fn(), list: vi.fn(), create: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: () => true, fiscalEnvironment: "live" }) }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  webhooks: { list: mocks.list, deliveries: mocks.deliveries, retryDelivery: vi.fn(), create: mocks.create, delete: vi.fn(), test: vi.fn() },
  collectAll: async () => [],
}));

const t = en.Webhooks;
const INVOICE = "123e4567-e89b-12d3-a456-426614174000";
const lastQuery = () => mocks.deliveries.mock.calls.at(-1)![0] as Record<string, unknown>;

beforeEach(() => {
  mocks.list.mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
  mocks.deliveries.mockResolvedValue({ items: [], hasMore: false, nextCursor: null });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const show = () => render(<NextIntlClientProvider locale="en" messages={en}><WebhooksPage /></NextIntlClientProvider>);

describe("webhooks page filters", () => {
  it("starts with the last 24 hours and no other filter", async () => {
    show();
    await screen.findByText(t.noDeliveries);
    expect(lastQuery()).toMatchObject({ hours: 24, environment: "live" });
    expect(lastQuery().status).toBeUndefined();
    expect(lastQuery().invoice_id).toBeUndefined();
  });

  it("asks for the period, status and event chosen", async () => {
    show();
    await screen.findByText(t.noDeliveries);
    fireEvent.change(screen.getByLabelText(t.filters.period), { target: { value: "720" } });
    fireEvent.change(screen.getByLabelText(t.filters.status), { target: { value: "failed" } });
    fireEvent.change(screen.getByLabelText(t.filters.event), { target: { value: "nfse.invoice.authorized" } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ hours: 720, status: "failed", event_type: "nfse.invoice.authorized" }));
    expect(await screen.findByText(t.noDeliveriesFiltered)).toBeTruthy();
  });

  it("filters by invoice only once the id is complete", async () => {
    show();
    await screen.findByText(t.noDeliveries);
    const input = screen.getByLabelText(t.filters.invoice);
    fireEvent.change(input, { target: { value: "123e45" } });
    expect(screen.getByRole("alert").textContent).toBe(t.filters.invoiceInvalid);
    expect(lastQuery().invoice_id).toBeUndefined();
    fireEvent.change(input, { target: { value: INVOICE } });
    await waitFor(() => expect(lastQuery().invoice_id).toBe(INVOICE));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears every filter", async () => {
    show();
    await screen.findByText(t.noDeliveries);
    fireEvent.change(screen.getByLabelText(t.filters.status), { target: { value: "failed" } });
    fireEvent.click(await screen.findByRole("button", { name: t.filters.clear }));
    await waitFor(() => expect(lastQuery().status).toBeUndefined());
    expect((screen.getByLabelText(t.filters.status) as HTMLSelectElement).value).toBe("");
  });
});

describe("new endpoint form", () => {
  it("lists every webhook event, grouped by NFS-e, NF-e and NFC-e", async () => {
    show();
    await screen.findByText(t.noDeliveries);
    fireEvent.click(screen.getByRole("button", { name: t.newEndpoint }));
    for (const group of [t.eventGroups.nfse, t.eventGroups.nfe, t.eventGroups.nfce]) expect(await screen.findByText(group)).toBeTruthy();
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(WEBHOOK_EVENT_OPTIONS.length);
  });

  it("sends an NF-e and an NFC-e event when they are ticked", async () => {
    mocks.create.mockResolvedValue({ id: "w1", url: "https://x.test/h", events: [], active: true, createdAt: "", secret: "whsec_1" });
    show();
    await screen.findByText(t.noDeliveries);
    fireEvent.click(screen.getByRole("button", { name: t.newEndpoint }));
    fireEvent.change(await screen.findByPlaceholderText(t.modal.urlPlaceholder), { target: { value: "https://x.test/h" } });
    const form = within(await screen.findByRole("dialog"));
    fireEvent.click(form.getByText(t.events.nfe.document.authorized.label).closest("button")!);
    fireEvent.click(form.getByText(t.events.nfce.contingency.deadline_near.label).closest("button")!);
    fireEvent.click(screen.getByRole("button", { name: t.modal.createEndpoint }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create.mock.calls[0][0].events).toEqual(["nfe.document.authorized", "nfce.contingency.deadline_near"]);
  });
});
