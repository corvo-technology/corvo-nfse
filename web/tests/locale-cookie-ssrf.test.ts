import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy, resolveLocale } from "@/proxy";

const hostile = ["/127.0.0.1:9999/x?", "%2Fattacker.example", "//evil", "en/../..", "a".repeat(5000), "https://evil.example"];
const withCookie = (path: string, value: string) =>
  proxy(new NextRequest(`https://www.corvo.tech${path}`, { headers: { cookie: `NEXT_LOCALE=${value}` } }));

describe("cookie de idioma hostil", () => {
  it.each(hostile)("%s: o rewrite fica no mesmo servidor e usa o idioma padrão", (value) => {
    const target = new URL(withCookie("/rota-desconhecida", value).headers.get("x-middleware-rewrite")!);
    expect(target.origin).toBe("https://www.corvo.tech");
    expect(target.pathname).toBe("/pt/__not-found");
  });

  it("idiomas válidos continuam funcionando", () => {
    for (const locale of ["pt", "en"]) {
      const target = new URL(withCookie("/rota-desconhecida", locale).headers.get("x-middleware-rewrite")!);
      expect(target.origin).toBe("https://www.corvo.tech");
      expect(target.pathname).toBe(`/${locale}/__not-found`);
    }
  });

  it("cookie hostil em /signup não gera redirect para outro servidor", () => {
    const location = new URL(withCookie("/signup", "//evil").headers.get("location")!);
    expect(location.origin).toBe("https://www.corvo.tech");
    expect(location.pathname).toBe("/pt/start");
  });

  it("resolveLocale só aceita idiomas do roteamento", () => {
    expect(resolveLocale("en")).toBe("en");
    expect(resolveLocale("pt")).toBe("pt");
    for (const value of [...hostile, "EN", "", null, undefined]) expect(resolveLocale(value)).toBe("pt");
  });
});
