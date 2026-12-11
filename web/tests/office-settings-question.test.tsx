// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OfficeModeCard } from "@/components/settings/office-mode-card";
import { OfficeQuestion } from "@/components/office/office-question";
import { ApiError, type TenantSettings } from "@/lib/api";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), list: vi.fn(), push: vi.fn(), admin: true }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), tenantSettings: { get: mocks.get, update: mocks.update }, companies: { list: mocks.list } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ tenantId: "t1", can: () => mocks.admin }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));

const settings = (extra: Partial<TenantSettings> = {}): TenantSettings => ({ proxyMode: false, proxyModeAvailable: true, defaultDpsSeries: null, effectiveDefaultDpsSeries: "1", ...extra });
const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="pt" messages={messages}>{node}</NextIntlClientProvider>);

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); mocks.admin = true; mocks.get.mockResolvedValue(settings()); mocks.list.mockResolvedValue({ items: [] }); });
afterEach(cleanup);

describe("OfficeQuestion", () => {
  it("asks an admin of an empty workspace, and Sim turns the mode on and goes to Empresas", async () => {
    mocks.update.mockResolvedValue(settings({ proxyMode: true }));
    wrap(<OfficeQuestion />);
    await screen.findByText("Você é escritório de contabilidade e emite NFS-e por clientes com procuração?");
    fireEvent.click(screen.getByRole("button", { name: "Sim, sou escritório" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ proxyMode: true }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/app/companies"));
  });

  it("Não hides the question and it stays hidden", async () => {
    const view = wrap(<OfficeQuestion />);
    fireEvent.click(await screen.findByRole("button", { name: "Não" }));
    expect(screen.queryByTestId("office-question")).toBeNull();
    view.unmount();
    wrap(<OfficeQuestion />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("office-question")).toBeNull();
  });

  it("is never shown when the installation does not offer the mode", async () => {
    mocks.get.mockResolvedValue(settings({ proxyModeAvailable: false }));
    wrap(<OfficeQuestion />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(screen.queryByTestId("office-question")).toBeNull();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("is not shown once the workspace has a company, nor to a non-admin", async () => {
    mocks.list.mockResolvedValue({ items: [{ id: "c1" }] });
    const view = wrap(<OfficeQuestion />);
    await waitFor(() => expect(mocks.list).toHaveBeenCalled());
    expect(screen.queryByTestId("office-question")).toBeNull();
    view.unmount();
    mocks.admin = false;
    mocks.get.mockClear();
    wrap(<OfficeQuestion />);
    expect(mocks.get).not.toHaveBeenCalled();
    expect(screen.queryByTestId("office-question")).toBeNull();
  });

  it("goes on quietly when the API says the mode is unavailable", async () => {
    mocks.update.mockRejectedValue(new ApiError(422, "no", "ERROR_PROXY_MODE_UNAVAILABLE"));
    wrap(<OfficeQuestion />);
    fireEvent.click(await screen.findByRole("button", { name: "Sim, sou escritório" }));
    await waitFor(() => expect(screen.queryByTestId("office-question")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});

describe("OfficeModeCard", () => {
  it("turns the mode on and then shows the default series field", async () => {
    const onChange = vi.fn();
    mocks.update.mockResolvedValue(settings({ proxyMode: true, effectiveDefaultDpsSeries: "2" }));
    wrap(<OfficeModeCard settings={settings()} onChange={onChange} />);
    expect(screen.queryByLabelText("Série padrão da DPS")).toBeNull();
    fireEvent.click(screen.getByRole("switch"));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ proxyMode: true }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ proxyMode: true }));
  });

  it("explains the refusal to turn it off while companies use a proxy certificate", async () => {
    mocks.update.mockRejectedValue(new ApiError(409, "in use", "ERROR_PROXY_MODE_IN_USE"));
    wrap(<OfficeModeCard settings={settings({ proxyMode: true })} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("switch"));
    await screen.findByText(/Ainda há empresas emitindo com certificado de escritório/);
  });

  it("says the series could not be saved, not that it is invalid, when the request breaks", async () => {
    mocks.update.mockRejectedValue(new ApiError(500, "boom"));
    wrap(<OfficeModeCard settings={settings({ proxyMode: true })} onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    await screen.findByText(/Não foi possível salvar a série/);
    expect(screen.queryByText(/Série inválida/)).toBeNull();
  });

  it("saves the default series, and an empty field goes back to the default", async () => {
    mocks.update.mockResolvedValue(settings({ proxyMode: true, defaultDpsSeries: "5" }));
    wrap(<OfficeModeCard settings={settings({ proxyMode: true, effectiveDefaultDpsSeries: "2" })} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Série padrão da DPS"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({ defaultDpsSeries: "5" }));
    fireEvent.change(screen.getByLabelText("Série padrão da DPS"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith({ defaultDpsSeries: null }));
  });
});
