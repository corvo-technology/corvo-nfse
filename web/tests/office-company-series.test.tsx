// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanySeriesCard } from "@/components/office/company-series-card";
import { ApiError } from "@/lib/api";
import type { Company } from "@/lib/types";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ setDpsSeries: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), companies: { setDpsSeries: mocks.setDpsSeries } }));

const company = (): Company => ({ id: "c1", tenantId: "t1", legalName: "Empresa Teste", taxId: "11222333000181", taxRegime: "MEI", simpleNational: false, environment: "live", address: {}, status: "ready", dpsSeries: "2", certificateId: null, createdAt: "2026-01-01", updatedAt: "2026-01-01" });
const onChanged = vi.fn();
const renderCard = () => render(<NextIntlClientProvider locale="pt" messages={messages}><CompanySeriesCard company={company()} onChanged={onChanged} /></NextIntlClientProvider>);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("CompanySeriesCard", () => {
  it("changes the DPS series", async () => {
    mocks.setDpsSeries.mockResolvedValueOnce({ series: "3", lastNumber: 0 });
    renderCard();
    fireEvent.change(screen.getByLabelText("Série da DPS"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    await waitFor(() => expect(mocks.setDpsSeries).toHaveBeenCalledWith("c1", "3"));
    expect(onChanged).toHaveBeenCalledWith(expect.objectContaining({ dpsSeries: "3" }));
  });

  it("refuses a series that is not a number from 1 to 99999 without calling the API", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText("Série da DPS"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    expect(mocks.setDpsSeries).not.toHaveBeenCalled();
    expect(screen.getByText(/Série inválida/)).toBeTruthy();
  });

  it("says the save failed, not that the series is invalid, when the request breaks", async () => {
    mocks.setDpsSeries.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Salvar série" }));
    await screen.findByText(/Não foi possível salvar a série/);
    expect(screen.queryByText(/Série inválida/)).toBeNull();
  });
});
