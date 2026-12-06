import { describe, expect, it } from "vitest";
import { BATCH_LIMIT, daysLeft, officeCertificateOf, parseBatchLines } from "@/lib/office";
import type { OfficeCertificate } from "@/lib/api";

const cert = (id: string): OfficeCertificate => ({ id, status: "active", holderName: "Maria Teste", holderKind: "cpf", validFrom: "2026-01-01", validUntil: "2027-01-01", companiesCount: 2, createdAt: "2026-01-01" });

describe("parseBatchLines", () => {
  it("reads one CNPJ per line, with or without punctuation, and skips blank lines", () => {
    const lines = parseBatchLines("11.222.333/0001-81\n\n11444777000161\r\n");
    expect(lines.map((line) => [line.line, line.cnpj, line.problem])).toEqual([[1, "11222333000181", null], [3, "11444777000161", null]]);
  });

  it("flags an invalid CNPJ and a repeated one, keeping the first", () => {
    const lines = parseBatchLines("11222333000181\n12345678000100\n11.222.333/0001-81");
    expect(lines.map((line) => line.problem)).toEqual([null, "invalid", "duplicate"]);
  });

  it("takes the Simples Nacional rate after a semicolon, with comma or dot", () => {
    const [a, b, c] = parseBatchLines("11222333000181;6,54\n11444777000161; 4.5\n11222333000181;abc");
    expect(a.aliquota).toBe("6.54");
    expect(b.aliquota).toBe("4.5");
    expect(c.aliquota).toBeUndefined();
  });

  it("flags a rate that is typed but is not a number, instead of dropping it silently", () => {
    const [a, b, c] = parseBatchLines("11222333000181;abc\n11444777000161;\n45723174000110;6,5%");
    expect(a.problem).toBe("rate");
    expect(b.problem).toBeNull();
    expect(c.problem).toBe("rate");
  });

  it("knows the limit of one call", () => {
    expect(BATCH_LIMIT).toBe(100);
  });
});

describe("office certificates", () => {
  it("finds the office certificate of a company, and none for an own or empty id", () => {
    expect(officeCertificateOf("a", [cert("a"), cert("b")])?.id).toBe("a");
    expect(officeCertificateOf("own", [cert("a")])).toBeUndefined();
    expect(officeCertificateOf(null, [cert("a")])).toBeUndefined();
  });

  it("counts the days left, negative once expired", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    expect(daysLeft("2026-12-08T00:00:00Z", now)).toBe(7);
    expect(daysLeft("2026-11-30T00:00:00Z", now)).toBeLessThan(0);
  });
});
