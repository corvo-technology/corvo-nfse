import { describe, expect, it, vi } from "vitest";
import type { IntegrationConnection, IntegrationSale } from "@/lib/api";
import { ConnectError, connectProvider, connectionStatus, explainError, BLOCK_REASONS, pendingCount, saleStatus } from "@/lib/integrations";

const connection = (over: Partial<IntegrationConnection> = {}): IntegrationConnection => ({
  id: "c1", provider: "woovi", environment: "test", companyId: "co1", state: "active", externalAccountId: "acc", activeFrom: null,
  webhookUrl: "https://api.corvo.tech/v1/integrations/inbound/PUB", createdAt: "2026-10-29T12:00:00Z", ...over,
});
const sale = (over: Partial<IntegrationSale> = {}): IntegrationSale => ({
  id: "s1", operationKey: "charge:1", commercialState: "paid", fiscalStatus: "submitted", blockReason: null, amountCents: 4990, currency: "BRL",
  customer: { name: "Maria", email: null, taxId: "52998224725", taxIdMasked: false }, paidAt: "2026-10-29T15:00:00Z", invoiceId: "inv1",
  createdAt: "2026-10-29T15:00:00Z", updatedAt: "2026-10-29T15:00:00Z", ...over,
});

describe("connectionStatus", () => {
  it.each([
    ["active", "active", "accent"], ["paused", "paused", "warn"], ["reauth_required", "reconnect", "danger"], ["draft", "draft", "gray"], ["disconnected", "disconnected", "gray"],
  ] as const)("%s -> %s", (state, key, tone) => {
    expect(connectionStatus(connection({ state }))).toEqual({ key, tone });
  });
});

describe("saleStatus", () => {
  it("an issued sale", () => expect(saleStatus(sale())).toMatchObject({ key: "issued", tone: "accent", canFixCustomer: false, canRetry: false }));
  it("a sale waiting for the customer document can be fixed", () => {
    expect(saleStatus(sale({ fiscalStatus: "needs_attention", blockReason: "customer_tax_id_missing", invoiceId: null }))).toMatchObject({ key: "waitingCustomer", tone: "warn", canFixCustomer: true, canResolve: true, canRetry: true });
  });
  it.each(["invoice_rejected", "quota_exceeded", "company_not_ready", "no_rule", "ambiguous_rule"])("%s needs attention and can be retried", (blockReason) => {
    expect(saleStatus(sale({ fiscalStatus: "needs_attention", blockReason, invoiceId: null }))).toMatchObject({ key: "needsAttention", tone: "danger", canFixCustomer: false, canResolve: true, canRetry: true });
  });
  it("a refund after the invoice is flagged but stays issued", () => {
    expect(saleStatus(sale({ commercialState: "refunded", blockReason: "refund_after_invoice" }))).toMatchObject({ key: "refundedAfterInvoice", tone: "warn" });
  });
  it("a cancellation requested for the invoice shows as requested, and the invoice stays reachable", () => {
    expect(saleStatus(sale({ commercialState: "refunded", blockReason: "cancel_requested" }))).toMatchObject({ key: "cancelRequested", tone: "warn", canRetry: false });
  });
  it("a cancellation that could not be requested needs attention and can be retried, even though the invoice exists", () => {
    expect(saleStatus(sale({ commercialState: "refunded", fiscalStatus: "needs_attention", blockReason: "cancel_failed" }))).toMatchObject({ key: "cancelFailed", tone: "danger", canRetry: true });
  });
  it("a failed cancellation counts as something that needs the customer", () => {
    expect(pendingCount([sale({ fiscalStatus: "needs_attention", blockReason: "cancel_failed" }), sale({ blockReason: "cancel_requested" })])).toBe(1);
  });
  it.each(["refunded", "disputed"] as const)("a %s sale without invoice is not issued", (commercialState) => {
    expect(saleStatus(sale({ commercialState, fiscalStatus: "blocked", blockReason: commercialState, invoiceId: null }))).toMatchObject({ key: "notIssuedRefund", tone: "gray", canRetry: false });
  });
  it("a sale blocked because the connection was paused can be retried", () => {
    expect(saleStatus(sale({ fiscalStatus: "blocked", blockReason: "connection_inactive", invoiceId: null }))).toMatchObject({ key: "blocked", canRetry: true });
  });
  it("a sale from before the start date is blocked without a retry", () => {
    expect(saleStatus(sale({ fiscalStatus: "blocked", blockReason: "before_active_from", invoiceId: null }))).toMatchObject({ key: "blocked", canRetry: false });
  });
  it("a sale not yet processed", () => expect(saleStatus(sale({ fiscalStatus: "none", invoiceId: null }))).toMatchObject({ key: "processing", tone: "gray" }));
});

it("pendingCount counts only sales that need the customer's action", () => {
  expect(pendingCount([sale(), sale({ fiscalStatus: "needs_attention", blockReason: "customer_tax_id_missing", invoiceId: null }), sale({ fiscalStatus: "needs_attention", blockReason: "quota_exceeded", invoiceId: null }), sale({ fiscalStatus: "blocked", blockReason: "refunded", invoiceId: null })])).toBe(2);
});

describe("connectProvider", () => {
  const input = { provider: "woovi", companyId: "co1", environment: "test" as const, credentials: {}, sendEmail: true };
  const api = () => ({
    create: vi.fn().mockResolvedValue(connection({ state: "draft", webhookUrl: "https://api.corvo.tech/v1/integrations/inbound/PUB?webhookSecret=s" })),
    validate: vi.fn().mockResolvedValue(connection()), putRules: vi.fn().mockResolvedValue([]), activate: vi.fn().mockResolvedValue(connection()), disconnect: vi.fn().mockResolvedValue(connection({ state: "disconnected" })),
  });

  it("creates, validates, sets the rule and activates, in that order, and returns the url from the create response", async () => {
    const calls: string[] = [];
    const a = api();
    for (const name of ["create", "validate", "putRules", "activate"] as const) a[name].mockImplementation(async () => { calls.push(name); return name === "create" ? connection({ state: "draft", webhookUrl: "URL?webhookSecret=s" }) : connection(); });
    const result = await connectProvider(input, a);
    expect(calls).toEqual(["create", "validate", "putRules", "activate"]);
    expect(result).toEqual({ connection: expect.objectContaining({ id: "c1" }), webhookUrl: "URL?webhookSecret=s", secrets: {} });
    expect(a.create).toHaveBeenCalledWith(expect.objectContaining({ provider: "woovi", companyId: "co1", environment: "test", credentials: {}, activeFrom: expect.any(String) }));
    expect(a.putRules).toHaveBeenCalledWith("c1", [{ service: {}, sendEmail: true }]);
    expect(a.disconnect).not.toHaveBeenCalled();
  });
  it("with awaitSecret it validates and sets the rule but leaves the connection as a draft, keeping the address", async () => {
    const a = api();
    const result = await connectProvider({ ...input, awaitSecret: true }, a);
    expect(a.validate).toHaveBeenCalled();
    expect(a.putRules).toHaveBeenCalled();
    expect(a.activate).not.toHaveBeenCalled();
    expect(result.connection.state).toBe("draft");
    expect(result.webhookUrl).toContain("webhookSecret=s");
  });
  it("a failure while creating leaves nothing to clean up", async () => {
    const a = api();
    a.create.mockRejectedValue(new Error("company not found"));
    await expect(connectProvider(input, a)).rejects.toMatchObject({ step: "create", message: "company not found" });
    expect(a.disconnect).not.toHaveBeenCalled();
  });
  it.each([["validate", "validate"], ["putRules", "rules"], ["activate", "activate"]] as const)("a failure at %s disconnects the new connection and names the step (%s)", async (call, step) => {
    const a = api();
    a[call].mockRejectedValue(new Error("boom"));
    const error = await connectProvider(input, a).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectError);
    expect(error).toMatchObject({ step, message: "boom" });
    expect(a.disconnect).toHaveBeenCalledWith("c1");
  });
  it("still reports the original error when the clean-up fails too", async () => {
    const a = api();
    a.validate.mockRejectedValue(new Error("Woovi recusou o AppID"));
    a.disconnect.mockRejectedValue(new Error("network"));
    await expect(connectProvider(input, a)).rejects.toMatchObject({ step: "validate", message: "Woovi recusou o AppID" });
  });
  it("sets no fixed description, so each invoice uses what the platform sent for that sale", async () => {
    const a = api();
    await connectProvider(input, a);
    expect(a.putRules).toHaveBeenCalledWith("c1", [{ service: {}, sendEmail: true }]);
  });
});

describe("explainError", () => {
  it("knows every block reason", () => {
    for (const code of BLOCK_REASONS) expect(explainError(code)).toEqual({ kind: "reason", code });
  });
  it("turns known technical messages into a text key", () => {
    expect(explainError("Woovi charge has no correlationID")).toEqual({ kind: "known", key: "noCorrelationId" });
    expect(explainError("customer.email: customer.email is required when email notification is enabled")).toEqual({ kind: "known", key: "emailRequired" });
    expect(explainError("refund_sale_not_found")).toEqual({ kind: "known", key: "refundNotFound" });
  });
  it("keeps what it does not know and says nothing for an empty text", () => {
    expect(explainError("boom")).toEqual({ kind: "unknown", raw: "boom" });
    expect(explainError(null)).toBeNull();
  });
  it("an ignored sale is not pending", () => {
    expect(saleStatus(sale({ fiscalStatus: "blocked", blockReason: "ignored_by_user", invoiceId: null }))).toMatchObject({ key: "ignored", canResolve: false });
  });
});

describe("saleStatus of a delayed invoice", () => {
  const delayed = (over: Partial<Parameters<typeof saleStatus>[0]>) => saleStatus({ fiscalStatus: "submitted", blockReason: null, commercialState: "paid", invoiceId: "inv", ...over });
  const waiting = { invoiceScheduledFor: "2027-01-12T12:00:00Z" };

  it("never reads as issued while it waits", () => {
    expect(delayed(waiting)).toMatchObject({ key: "scheduled", tone: "gray" });
    expect(delayed({ ...waiting, commercialState: "disputed", blockReason: "refund_after_invoice" })).toMatchObject({ key: "scheduled", tone: "warn" });
  });

  it("says when it did not go out", () => {
    expect(delayed({ invoiceNotIssued: true, commercialState: "refunded", blockReason: "refunded_before_issue" }).key).toBe("refundedNotIssued");
    expect(delayed({ invoiceNotIssued: true }).key).toBe("blocked");
  });
});
