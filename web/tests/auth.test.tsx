// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/lib/auth";
import { setCsrfToken, getCsrfToken, request } from "@/lib/api";
import { markPendingLogin } from "@/lib/last-login";
import { session } from "./fixtures";
const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const wrapper = ({ children }: { children: React.ReactNode }) => <AuthProvider>{children}</AuthProvider>;
beforeEach(() => { setCsrfToken(null); fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); vi.stubGlobal("BroadcastChannel", undefined); vi.stubGlobal("localStorage", window.localStorage); vi.stubGlobal("sessionStorage", window.sessionStorage); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("restores exclusively from the cookie session, clears old caches and keeps CSRF in memory", async () => {
  localStorage.setItem("corvo_user", JSON.stringify({ id: "forged-user" })); fetchMock.mockResolvedValue(reply({ data: session }));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("authenticated"));
  expect(result.current.session?.context.authUserId).toBe("user-1"); expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0); expect(getCsrfToken()).toBe("test-csrf");
  expect(result.current.can("nfse.invoices.issue")).toBe(true); expect(result.current.can("unknown.permission")).toBe(false);
});
it("distinguishes anonymous 401 from a service failure and can recover", async () => {
  fetchMock.mockResolvedValueOnce(reply({ message: "API unavailable" }, 502)).mockResolvedValueOnce(reply({ data: session }));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("error"));
  expect(result.current.isAuthenticated).toBe(false); await act(() => result.current.refreshSession()); expect(result.current.status).toBe("authenticated");
});
it("does not trust an old cached identity when the server rejects its cookie", async () => {
  localStorage.setItem("corvo_user", JSON.stringify({ id: "fake", role: "admin" })); fetchMock.mockResolvedValue(reply({ message: "Expired" }, 401));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("anonymous")); expect(result.current.tenantId).toBeNull();
});
it("verifies exactly once, ignores focus refresh during login and then loads the session", async () => {
  fetchMock.mockResolvedValueOnce(reply({}, 401));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("anonymous"));
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((r) => { resolve = r; })).mockResolvedValueOnce(reply({ data: session }));
  await act(async () => {
    const login = result.current.verifyCode("person@example.com", "challenge-1", "123456");
    window.dispatchEvent(new Event("focus")); resolve(reply({ data: { csrfToken: "issued" } })); await login;
  });
  expect(fetchMock).toHaveBeenCalledTimes(3); expect(result.current.status).toBe("authenticated"); expect(getCsrfToken()).toBe("test-csrf");
});
it("recovers a created cookie after the next session request fails without replaying OTP", async () => {
  fetchMock.mockResolvedValueOnce(reply({}, 401)).mockResolvedValueOnce(reply({ data: { csrfToken: "issued" } })).mockRejectedValueOnce(new Error("network"));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("anonymous"));
  const issued = vi.fn(); await act(async () => { await expect(result.current.verifyCode("person@example.com", "challenge", "123456", issued)).rejects.toMatchObject({ status: 0 }); });
  expect(issued).toHaveBeenCalledOnce(); fetchMock.mockResolvedValueOnce(reply({ data: session })); await act(() => result.current.refreshSession());
  expect(result.current.status).toBe("authenticated"); expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/verify"))).toHaveLength(1);
});
it("retains a session on failed logout and clears it only after revocation succeeds", async () => {
  fetchMock.mockResolvedValueOnce(reply({ data: session })); const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("authenticated"));
  fetchMock.mockRejectedValueOnce(new Error("offline")); await act(async () => { await expect(result.current.logout()).rejects.toMatchObject({ status: 0 }); }); expect(result.current.status).toBe("authenticated");
  fetchMock.mockResolvedValueOnce(reply(null, 204)); await act(() => result.current.logout()); expect(result.current.status).toBe("anonymous"); expect(getCsrfToken()).toBeNull();
});
it("replaces tenant, permissions and CSRF with the switch response", async () => {
  fetchMock.mockResolvedValueOnce(reply({ data: session })); const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("authenticated"));
  fetchMock.mockResolvedValueOnce(reply({ data: { ...session, activeTenantId: "tenant-2", permissions: ["billing.view"], csrfToken: "new-csrf" } }));
  await act(() => result.current.switchTenant("tenant-2")); expect(result.current.tenantId).toBe("tenant-2"); expect(result.current.can("nfse.invoices.issue")).toBe(false); expect(getCsrfToken()).toBe("new-csrf");
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ tenantId: "tenant-2" });
});
it("reloads the session when the API says the workspace changed", async () => {
  fetchMock.mockResolvedValueOnce(reply({ data: session })); const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("authenticated"));
  fetchMock.mockResolvedValueOnce(reply({ code: "ERROR_WORKSPACE_CHANGED", message: "moved" }, 409)).mockResolvedValueOnce(reply({ data: { ...session, activeTenantId: "tenant-own" } }));
  await act(async () => { await expect(request("/companies")).rejects.toMatchObject({ status: 409 }); });
  await waitFor(() => expect(result.current.tenantId).toBe("tenant-own"));
  expect(result.current.status).toBe("authenticated");
});
it("remembers the pending sign-in method once the first session check is authenticated, and keeps it after logout", async () => {
  sessionStorage.setItem("corvo_pending_login", "google"); fetchMock.mockResolvedValueOnce(reply({ data: session }));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("authenticated"));
  expect(localStorage.getItem("corvo_last_login")).toBe("google"); expect(sessionStorage.getItem("corvo_pending_login")).toBeNull();
  fetchMock.mockResolvedValueOnce(reply(null, 204)); await act(() => result.current.logout());
  expect(localStorage.getItem("corvo_last_login")).toBe("google");
});
it("does not let an abandoned social click overwrite the sign-in done in another tab", async () => {
  sessionStorage.setItem("corvo_pending_login", "google"); fetchMock.mockResolvedValueOnce(reply({}, 401));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("anonymous"));
  expect(sessionStorage.getItem("corvo_pending_login")).toBeNull();
  // The other tab signs in by email: localStorage is shared, sessionStorage is not.
  localStorage.setItem("corvo_last_login", "email");
  fetchMock.mockResolvedValueOnce(reply({ data: session })); await act(async () => { window.dispatchEvent(new Event("focus")); });
  await waitFor(() => expect(result.current.status).toBe("authenticated"));
  expect(localStorage.getItem("corvo_last_login")).toBe("email");
});
it("checks the session again when the page comes back from the back/forward cache", async () => {
  fetchMock.mockResolvedValueOnce(reply({}, 401));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("anonymous"));
  // Social click, then "back": the page is restored as it was, without mounting again.
  sessionStorage.setItem("corvo_pending_login", "google"); fetchMock.mockResolvedValueOnce(reply({}, 401));
  await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
  await waitFor(() => expect(sessionStorage.getItem("corvo_pending_login")).toBeNull());
});
it.each([
  ["a network error", () => Promise.reject(new Error("offline"))],
  ["a server error", () => Promise.resolve(reply({ message: "API unavailable" }, 502))],
])("keeps the pending method after %s", async (_case, failure) => {
  sessionStorage.setItem("corvo_pending_login", "google"); fetchMock.mockImplementationOnce(failure);
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(result.current.status).toBe("error"));
  expect(sessionStorage.getItem("corvo_pending_login")).toBe("google");
});
it("keeps a social click made while the anonymous check was still in flight", async () => {
  let resolve!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  const { result } = renderHook(useAuth, { wrapper }); await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  markPendingLogin("github");
  await act(async () => { resolve(reply({}, 401)); });
  await waitFor(() => expect(result.current.status).toBe("anonymous"));
  expect(sessionStorage.getItem("corvo_pending_login")).toBe("github");
});
