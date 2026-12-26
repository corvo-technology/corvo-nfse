// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MeiLimitCard } from "@/components/companies/mei-limit-card";
import { MeiLimitNotice } from "@/components/companies/mei-limit-notice";
import { InvoiceCalculationPanel } from "@/components/dashboard/invoice-calculation-panel";
import { ApiError } from "@/lib/api";
import type { InvoiceCalculation } from "@/lib/types";
import messages from "@/messages/pt.json";

const mocks = vi.hoisted(() => ({ meiLimit: vi.fn(), setManual: vi.fn() }));
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return {
    ...api,
    companies: {
      ...api.companies,
      meiLimit: mocks.meiLimit,
      setMeiManualRevenue: mocks.setManual,
    },
  };
});

const mei = (over: Record<string, unknown> = {}) => ({
  applicable: true,
  year: 2026,
  limit: 81000,
  toleranceLimit: 97200,
  proportional: false,
  openingDate: null,
  revenue: { total: 30375, corvo: 25000, portal: 3375, manual: 2000 },
  remaining: 50625,
  percentUsed: 37.5,
  status: "ok",
  note: "english note",
  ...over,
});
const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="pt" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.meiLimit.mockResolvedValue(mei());
});
afterEach(cleanup);

describe("MeiLimitCard", () => {
  it("shows the bar, the breakdown, the tolerance and the note in plain words", async () => {
    wrap(<MeiLimitCard companyId="c1" canManage />);
    await screen.findByText("Teto do MEI em 2026");
    expect(screen.getByTestId("mei-limit-status").textContent).toBe(
      "Dentro do limite",
    );
    expect(
      (screen.getByTestId("mei-limit-bar") as HTMLElement).style.width,
    ).toBe("37.5%");
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "38",
    );
    screen.getByText("Notas emitidas pela Corvo");
    screen.getByText("Outras NFS-e do portal nacional");
    screen.getByText("Informado por você");
    expect(document.body.textContent).toContain("até R$");
    expect(document.body.textContent).toContain("97.200,00");
    screen.getByText(/só entram na conta se você digitar/);
    expect(document.body.textContent).not.toContain("english note");
    expect(mocks.meiLimit.mock.calls[0][0]).toBe("c1");
  });

  it("stays hidden for a company that is not MEI", async () => {
    mocks.meiLimit.mockResolvedValue({ applicable: false, year: 2026 });
    wrap(<MeiLimitCard companyId="c1" canManage />);
    await waitFor(() => expect(mocks.meiLimit).toHaveBeenCalled());
    expect(screen.queryByTestId("mei-limit-card")).toBeNull();
  });

  it("clamps the bar at 100% and says the tolerance was passed", async () => {
    mocks.meiLimit.mockResolvedValue(
      mei({
        status: "tolerance_exceeded",
        percentUsed: 130,
        remaining: 0,
        revenue: { total: 105300, corvo: 105300, portal: 0, manual: 0 },
      }),
    );
    wrap(<MeiLimitCard companyId="c1" canManage />);
    await screen.findByText("Passou da tolerância");
    expect(
      (screen.getByTestId("mei-limit-bar") as HTMLElement).style.width,
    ).toBe("100%");
    expect(screen.getByTestId("mei-limit-bar").className).toContain(
      "bg-danger",
    );
  });

  it("explains the proportional first year with the opening date", async () => {
    mocks.meiLimit.mockResolvedValue(
      mei({ proportional: true, openingDate: "2026-03-10", limit: 60750 }),
    );
    wrap(<MeiLimitCard companyId="c1" canManage />);
    await screen.findByText(/Sua empresa abriu em 10\/03\/2026/);
  });

  it("saves the amount typed outside Corvo and shows the answer", async () => {
    mocks.setManual.mockResolvedValue(
      mei({
        revenue: { total: 31000, corvo: 25000, portal: 3375, manual: 2625.5 },
        percentUsed: 38.3,
      }),
    );
    wrap(<MeiLimitCard companyId="c1" canManage />);
    const input = await screen.findByLabelText(
      "Faturado fora da Corvo neste ano",
    );
    expect((input as HTMLInputElement).value).toBe("2.000,00");
    fireEvent.change(input, { target: { value: "262550" } });
    expect((input as HTMLInputElement).value).toBe("2.625,50");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await screen.findByText("Valor salvo.");
    expect(mocks.setManual).toHaveBeenCalledWith(
      "c1",
      expect.any(Number),
      2625.5,
    );
  });

  it("shows the error when saving fails", async () => {
    mocks.setManual.mockRejectedValue(new ApiError(500, "boom"));
    wrap(<MeiLimitCard companyId="c1" canManage />);
    await screen.findByLabelText("Faturado fora da Corvo neste ano");
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await screen.findByText(/\S/, { selector: "p[id$='-err']" });
  });

  it("does not offer the field to someone who cannot manage the company", async () => {
    wrap(<MeiLimitCard companyId="c1" canManage={false} />);
    await screen.findByText("Teto do MEI em 2026");
    expect(
      screen.queryByLabelText("Faturado fora da Corvo neste ano"),
    ).toBeNull();
  });
});

describe("MeiLimitNotice", () => {
  it("renders nothing without a MEI warning", () => {
    wrap(
      <MeiLimitNotice warnings={[{ code: "OTHER", message: "x" }, "text"]} />,
    );
    expect(screen.queryByTestId("mei-limit-notice")).toBeNull();
  });
  it("warns, with the API message, past the limit", () => {
    wrap(
      <MeiLimitNotice
        warnings={[
          {
            code: "MEI_LIMIT_EXCEEDED",
            message: "Esta nota leva o ano a R$ 82.000,00.",
          },
        ]}
      />,
    );
    const notice = screen.getByTestId("mei-limit-notice");
    expect(notice.className).toContain("banner-warn");
    expect(notice.textContent).toContain(
      "Esta nota leva o ano a R$ 82.000,00.",
    );
    expect(notice.textContent).toContain("você pode emitir mesmo assim");
  });
  it("uses the danger tone, alone, when the tolerance is passed", () => {
    wrap(
      <MeiLimitNotice
        warnings={[
          { code: "MEI_LIMIT_EXCEEDED", message: "a" },
          { code: "MEI_LIMIT_TOLERANCE_EXCEEDED", message: "b" },
        ]}
      />,
    );
    expect(screen.getAllByTestId("mei-limit-notice")).toHaveLength(1);
    expect(screen.getByTestId("mei-limit-notice").className).toContain(
      "banner-danger",
    );
    expect(
      screen.getByTestId("mei-limit-notice").getAttribute("data-code"),
    ).toBe("MEI_LIMIT_TOLERANCE_EXCEEDED");
  });
  it("shows up in the NFS-e calculation panel", () => {
    const result: InvoiceCalculation = {
      preEmission: true,
      status: "ready",
      disclaimer: "x",
      competenceDate: "2026-10-13",
      taxRegime: "MEI",
      taxes: {},
      withholdings: [],
      netReceivableAmount: "50.00",
      collectionWaived: false,
      warnings: [
        {
          code: "MEI_LIMIT_EXCEEDED",
          message: "Passa do teto.",
          step: "MeiLimit",
        },
      ],
      pendingFields: [],
      blocking: null,
    };
    wrap(
      <InvoiceCalculationPanel
        result={result}
        format={(value) => `R$ ${value}`}
      />,
    );
    expect(screen.getByTestId("mei-limit-notice").textContent).toContain(
      "Passa do teto.",
    );
  });
});
