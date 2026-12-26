// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HomePage } from "@/components/home/home-page";
import { ReferralProgramProvider } from "@/components/referrals/program-context";
import en from "@/messages/en.json";
import pt from "@/messages/pt.json";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/pt", useRouter: () => ({ push: vi.fn() }) }));

const wrap = (locale: "en" | "pt", stars?: number) => {
  render(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : pt}>
      <ReferralProgramProvider enabled={false}>
        <HomePage stars={stars} />
      </ReferralProgramProvider>
    </NextIntlClientProvider>,
  );
  return screen.getByRole("region", { name: locale === "pt" ? "O que falam da Corvo." : "What people say about Corvo." });
};
const texts = (scope: Element, selector: string) => [...scope.querySelectorAll(selector)].map((el) => el.textContent);
const keys = (value: object, prefix = ""): string[] =>
  Object.entries(value).flatMap(([key, child]) => (child && typeof child === "object" ? keys(child, `${prefix}${key}.`) : [`${prefix}${key}`]));

afterEach(cleanup);

describe("home social proof", () => {
  it("sits between the AI section and the plans", () => {
    const section = wrap("pt");
    expect(section.previousElementSibling!.getAttribute("aria-labelledby")).toBe("home-ai");
    expect(section.nextElementSibling!.id).toBe("pricing");
  });

  it("shows the quotes, the numbers and the code link in Portuguese", () => {
    const section = wrap("pt", 1234);
    expect(texts(section, "figure blockquote")).toEqual([
      "Suporte perfeito. Consegui emitir as NFS que precisava e continuarei usando a Corvo pelo meu agente.",
      "Funcionando. Vai ser meu motor de emissão de NF-e.",
      "Tem a Corvo, e ainda dá pra rodar self-hosted também.",
    ]);
    expect([...section.querySelectorAll("figcaption")].map((c) => texts(c, "span.block"))).toEqual([
      ["Cliente da Corvo", "Emite por um agente de IA"],
      ["Quem testou", "Comentário no X, dezembro de 2026"],
      ["Quem recomendou a um amigo", "Comentário no X, dezembro de 2026"],
    ]);
    expect(texts(section, "li")).toEqual(["+5.900notas processadas em testes", "1.234estrelas no GitHub", "9linguagens com biblioteca"]);
    const link = within(section).getByRole("link", { name: "Ver o código no GitHub" });
    expect(link.getAttribute("href")).toBe("https://github.com/corvo-technology/corvo-nfse");
  });

  it("shows them in English, saying the quotes were translated", () => {
    const section = wrap("en", 1234);
    expect(texts(section, "li")).toEqual(["+5,900invoices processed in testing", "1,234GitHub stars", "9languages with a library"]);
    const captions = texts(section, "figcaption");
    expect(captions).toHaveLength(3);
    for (const caption of captions) expect(caption).toContain("translated from Portuguese");
    expect(within(section).getByRole("link", { name: "See the code on GitHub" })).toBeTruthy();
  });

  it("has the same message keys in both languages", () => {
    expect(keys(pt).sort()).toEqual(keys(en).sort());
  });
});
