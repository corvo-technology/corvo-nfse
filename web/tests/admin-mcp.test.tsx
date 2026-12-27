// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { Component } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AuthorizePage from "@/app/(dashboard)/mcp/admin/authorize/page";
import ConnectionsPage from "@/app/(dashboard)/app/admin/mcp/page";
import { ApiError } from "@/lib/api";
import { proxyRoutes } from "@/lib/proxy-routes";
import en from "@/messages/en.json";

const mocks = vi.hoisted(() => ({
  status: "authenticated",
  replace: vi.fn(),
  api: { mcpConsent: vi.fn(), mcpConsentCode: vi.fn(), mcpConsentDecide: vi.fn(), mcpConnections: vi.fn(), mcpRevoke: vi.fn() },
}));
vi.mock("next/navigation", () => {
  const search = new URLSearchParams("client_id=corvo-platform-mcp-abcdefghij&redirect_uri=http%3A%2F%2Flocalhost%3A9%2Fcb&state=s&code_challenge=c&code_challenge_method=S256");
  const router = { replace: mocks.replace };
  return { useSearchParams: () => search, useRouter: () => router, notFound: () => { throw new Error("NOT_FOUND"); } };
});
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ status: mocks.status }) }));
vi.mock("@/lib/platform-admin", () => ({ platformAdmin: mocks.api }));

const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={en}>{node}</NextIntlClientProvider>);
const t = en.AdminMcpAuthorize;

/** Stands for Next's not-found boundary. */
class Boundary extends Component<{ children: React.ReactNode }, { message: string | null }> {
  state = { message: null as string | null };
  static getDerivedStateFromError(error: Error) { return { message: error.message }; }
  render() { return this.state.message ?? this.props.children; }
}

beforeEach(() => {
  mocks.status = "authenticated";
  mocks.api.mcpConsent.mockResolvedValue({
    client: { id: "c", name: "Agent" },
    redirect_host: "localhost:9",
    scopes: [{ name: "platform:read", required: true }, { name: "platform:roadmap", required: false }],
  });
  mocks.api.mcpConsentCode.mockResolvedValue({ challengeId: "ch-1", targetMasked: "o***@example.com" });
  mocks.api.mcpConsentDecide.mockResolvedValue({ redirect_url: "http://localhost:9/cb?code=x" });
  vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("admin MCP consent", () => {
  it("starts with roadmap unticked and asks for a code before approving", async () => {
    wrap(<AuthorizePage />);
    const [read, roadmap] = await screen.findAllByRole("checkbox");
    expect((read as HTMLInputElement).checked).toBe(true);
    expect((read as HTMLInputElement).disabled).toBe(true);
    expect((roadmap as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("button", { name: t.allow })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: t.sendCode }));
    const input = await screen.findByRole("textbox");
    expect(mocks.api.mcpConsentCode.mock.calls[0][1]).toEqual(["platform:read"]);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: t.allow }));
    await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith("http://localhost:9/cb?code=x"));
    expect(mocks.api.mcpConsentDecide.mock.calls[0].slice(1)).toEqual(["allow", { scopes: ["platform:read"], challenge_id: "ch-1", otp_code: "123456" }]);
  });

  it("drops the code when the scopes change", async () => {
    wrap(<AuthorizePage />);
    fireEvent.click(await screen.findByRole("button", { name: t.sendCode }));
    await screen.findByRole("textbox");
    fireEvent.click(screen.getAllByRole("checkbox")[1]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("is a page not found for anyone but the admin", async () => {
    mocks.api.mcpConsent.mockRejectedValue(new ApiError(404, "not found"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    wrap(<Boundary><AuthorizePage /></Boundary>);
    expect(await screen.findByText("NOT_FOUND")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    log.mockRestore();
  });

  it("sends an anonymous visitor to sign in and back", () => {
    mocks.status = "anonymous";
    wrap(<AuthorizePage />);
    expect(mocks.replace.mock.calls[0][0]).toContain(encodeURIComponent("/mcp/admin/authorize?"));
  });
});

describe("admin MCP connections", () => {
  const row = { id: "1", clientName: "Agent", scopes: ["platform:read"], createdAt: "2027-01-01T00:00:00Z", expiresAt: "2027-01-08T00:00:00Z", lastUsedAt: null, status: "active" };

  it("revokes after a confirmation", async () => {
    mocks.api.mcpConnections.mockResolvedValue([row]);
    mocks.api.mcpRevoke.mockResolvedValue(undefined);
    wrap(<ConnectionsPage />);
    fireEvent.click((await screen.findAllByRole("button", { name: en.Admin.mcp.revoke }))[0]);
    expect(mocks.api.mcpRevoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: en.Admin.mcp.revokeConfirm }));
    await waitFor(() => expect(mocks.api.mcpRevoke).toHaveBeenCalledWith("1"));
  });

  it("says when the server is switched off", async () => {
    mocks.api.mcpConnections.mockRejectedValue(new ApiError(404, "not found"));
    wrap(<ConnectionsPage />);
    expect(await screen.findByText(en.Admin.mcp.off)).toBeTruthy();
  });

  it("opens only these routes on the proxy", () => {
    const allowed = (path: string, method: string) => proxyRoutes.some(([re, methods]) => re.test(path) && methods.includes(method));
    expect(allowed("platform/mcp-consent/code", "POST")).toBe(true);
    expect(allowed("platform/mcp-connections/1", "DELETE")).toBe(true);
    for (const path of ["platform-mcp", "platform-mcp/token", "platform-mcp/register"]) expect(allowed(path, "POST")).toBe(false);
  });
});
