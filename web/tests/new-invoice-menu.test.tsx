// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NewInvoiceMenu } from "@/components/dashboard/new-invoice-menu";
import messages from "@/messages/en.json";

const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ can: (permission: string) => auth.permissions.includes(permission) }) }));

const renderMenu = () => render(<NextIntlClientProvider locale="en" messages={messages}><NewInvoiceMenu /></NextIntlClientProvider>);
afterEach(() => { cleanup(); auth.permissions = []; });

describe("NewInvoiceMenu", () => {
  it("goes straight to the service invoice form when the member cannot issue NF-e", () => {
    auth.permissions = ["nfse.invoices.issue"];
    renderMenu();
    expect(screen.getByRole("link", { name: /New invoice/ }).getAttribute("href")).toBe("/app/invoices/new");
  });

  it.each([
    ["both permissions", ["nfse.invoices.issue", "nfe.documents.issue"]],
    ["goods only: product or counter sale", ["nfe.documents.issue"]],
  ])("asks what was sold with %s", (_label, permissions) => {
    auth.permissions = permissions;
    renderMenu();
    expect(screen.getByRole("link", { name: /New invoice/ }).getAttribute("href")).toBe("/app/invoices/choose");
  });

  it("shows nothing to a member who can issue neither", () => {
    renderMenu();
    expect(screen.queryByText(/New invoice/)).toBeNull();
  });
});
