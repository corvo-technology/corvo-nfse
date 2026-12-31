// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { ImplementationForm, type ImplementationFormText } from "@/components/implementation/implementation-form";
import { isBrazilianPhone, validateImplementation, EMPTY_VALUES } from "@/lib/implementation";
import { proxyRoutes } from "@/lib/proxy-routes";

const TEXT = { pt: pt.SiteImplementation.form as ImplementationFormText, en: en.SiteImplementation.form as ImplementationFormText };
const fetchMock = vi.fn();
const field = (label: string) => screen.getByLabelText(label, { exact: false }) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const click = (element: HTMLElement) => act(async () => { fireEvent.click(element); });

function fill(text: ImplementationFormText) {
  type(text.name, "Marina Exemplo");
  type(text.company, "Padaria Fictícia");
  type(text.email, "marina@example.com");
  fireEvent.click(screen.getByRole("checkbox", { name: text.issueOptions.nfce }));
}

beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { cleanup(); fetchMock.mockReset(); vi.unstubAllGlobals(); delete window.turnstile; });

describe.each(["pt", "en"] as const)("setup request form (%s)", (locale) => {
  const text = TEXT[locale];
  const form = (siteKey: string | null = null) => render(<ImplementationForm locale={locale} siteKey={siteKey} text={text} />);

  it("says what to fix next to each required field and sends nothing", async () => {
    form();
    await click(screen.getByRole("button", { name: text.submit }));
    for (const message of [text.errors.name, text.errors.company, text.errors.email, text.errors.issues]) expect(screen.getByText(message)).toBeTruthy();
    expect(field(text.name).getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field(text.name).getAttribute("aria-describedby")!)?.textContent).toBe(text.errors.name);
    expect(document.activeElement).toBe(field(text.name));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps what was typed after a network failure and sends it again on retry", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(new Response("{}", { status: 202 }));
    form();
    fill(text);
    await click(screen.getByRole("button", { name: text.submit }));
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("contato@corvo.tech");
    expect(document.activeElement).toBe(alert);
    expect(field(text.name).value).toBe("Marina Exemplo");
    await click(screen.getByRole("button", { name: text.retry }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("heading", { name: text.success.title })).toBe(document.activeElement);
  });

  it("shows the contact address when the API cannot receive it (503)", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 503 }));
    form();
    fill(text);
    await click(screen.getByRole("button", { name: text.submit }));
    expect(screen.getByRole("link", { name: "contato@corvo.tech" }).getAttribute("href")).toBe("mailto:contato@corvo.tech");
    expect(screen.queryByRole("heading", { name: text.success.title })).toBeNull();
  });

  it("locks the button while sending, sends only what was filled and brings the data back", async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { answer = resolve; }));
    form();
    fill(text);
    fireEvent.click(screen.getByRole("radio", { name: text.serverOptions.unknown }));
    await click(screen.getByRole("button", { name: text.submit }));
    const sending = screen.getByRole("button", { name: text.sending }) as HTMLButtonElement;
    expect(sending.disabled).toBe(true);
    await click(sending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/proxy/v1/public/implementation-requests");
    expect(JSON.parse(init.body)).toEqual({ name: "Marina Exemplo", company: "Padaria Fictícia", email: "marina@example.com", issues: ["nfce"], server: "unknown" });
    await act(async () => { answer(new Response("{}", { status: 202 })); });
    await click(screen.getByRole("button", { name: text.success.edit }));
    expect(field(text.email).value).toBe("marina@example.com");
  });

  it("puts a refusal of the API next to its field", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ details: [{ field: "email" }] }), { status: 400 }));
    form();
    fill(text);
    await click(screen.getByRole("button", { name: text.submit }));
    expect(screen.getByText(text.errors.emailInvalid)).toBeTruthy();
    expect(document.activeElement).toBe(field(text.email));
  });

  it("sends the Turnstile proof and asks for a new one afterwards", async () => {
    const reset = vi.fn();
    window.turnstile = { render: (_element, options) => { (options.callback as (token: string) => void)("proof"); return "id"; }, reset, remove: () => {} };
    fetchMock.mockResolvedValue(new Response("{}", { status: 403 }));
    await act(async () => { form("site-key"); });
    fill(text);
    await click(screen.getByRole("button", { name: text.submit }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).turnstileToken).toBe("proof");
    expect(reset).toHaveBeenCalledWith("id");
    expect(screen.getByRole("alert").textContent).toContain(text.errors.robot.split("{email}")[0]);
  });

  it("sends nothing when no proof can be obtained", async () => {
    window.turnstile = { render: (_element, options) => { queueMicrotask(() => (options["error-callback"] as () => void)()); return "id"; }, reset: () => {}, remove: () => {} };
    vi.useFakeTimers();
    try {
      await act(async () => { form("site-key"); });
      fill(text);
      await click(screen.getByRole("button", { name: text.submit }));
      await act(async () => { await vi.advanceTimersByTimeAsync(21_000); });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain("contato@corvo.tech");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("rules", () => {
  it("validates like the API", () => {
    for (const phone of ["11987654321", "+55 (11) 98765-4321", "(14) 3322-1100", "55999998888"]) expect(isBrazilianPhone(phone)).toBe(true);
    for (const phone of ["98765-4321", "+1 415 555 0100", "11887654321"]) expect(isBrazilianPhone(phone)).toBe(false);
    expect(validateImplementation({ ...EMPTY_VALUES, name: "a", company: "b", email: "a@b", issues: ["nfe"], whatsapp: "1" })).toEqual({ email: "emailInvalid", whatsapp: "whatsapp" });
  });

  it("the browser may post the form through the proxy, and nothing else on that path", () => {
    const rule = proxyRoutes.find(([pattern]) => pattern.test("public/implementation-requests"));
    expect(rule?.[1]).toEqual(["POST"]);
  });
});
