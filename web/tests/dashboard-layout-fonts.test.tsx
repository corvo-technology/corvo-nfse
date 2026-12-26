import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/font/local", () => ({ default: ({ variable }: { variable: string }) => ({ variable: `var${variable}` }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/deployment-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/deployment-config")>()),
  fetchDeploymentConfig: async () => ({}),
}));

import DashboardRootLayout from "@/app/(dashboard)/layout";

describe("dashboard root layout", () => {
  it("puts the brand font classes on <html>", async () => {
    const html = (await DashboardRootLayout({ children: null })) as ReactElement<{ className: string }>;
    expect(isValidElement(html) && html.type).toBe("html");
    const classes = html.props.className.split(" ");
    expect(classes).toEqual(expect.arrayContaining([
      "public-fonts", "var--font-instrument", "var--font-instrument-ext", "var--font-jetbrains", "var--font-jetbrains-ext",
    ]));
  });
});
