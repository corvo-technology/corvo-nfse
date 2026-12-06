// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProxyRejectionHint } from "@/components/office/proxy-rejection-hint";
import messages from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
afterEach(cleanup);

describe("ProxyRejectionHint", () => {
  it("tells what to do at the Receita and links to the company certificate", () => {
    render(<NextIntlClientProvider locale="pt" messages={messages}><ProxyRejectionHint companyId="c1" /></NextIntlClientProvider>);
    expect(screen.getByText("Nota recusada por falta de procuração")).toBeTruthy();
    expect(screen.getByText(/Portal de Serviços da Receita/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver o certificado da empresa" }).getAttribute("href")).toBe("/app/companies/c1#certificado-escritorio");
  });
});
