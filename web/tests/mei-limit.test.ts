import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST, PUT } from "@/app/api/proxy/[...path]/route";
import {
  barPercent,
  isMeiWarningCode,
  meiWarnings,
  STATUS_TONE,
} from "@/lib/mei-limit";

it("keeps the bar between 0 and 100 even when the limit is passed", () => {
  expect(barPercent(37.5)).toBe(37.5);
  expect(barPercent(0)).toBe(0);
  expect(barPercent(118.2)).toBe(100);
  expect(barPercent(-5)).toBe(0);
  expect(barPercent(Number.NaN)).toBe(0);
});

it("maps each status to a tone, the tolerance being the strongest", () => {
  expect(STATUS_TONE).toEqual({
    ok: "ok",
    near: "warn",
    exceeded: "warn",
    tolerance_exceeded: "danger",
  });
});

it("picks only the MEI limit warnings, in object form", () => {
  const found = meiWarnings([
    { code: "MEI_LIMIT_EXCEEDED", message: "a" },
    { code: "IBPT_TABLE_EXPIRED", message: "b" },
    "plain text",
    { code: "MEI_LIMIT_TOLERANCE_EXCEEDED", message: "c" },
  ]);
  expect(found).toEqual([
    { code: "MEI_LIMIT_EXCEEDED", message: "a" },
    { code: "MEI_LIMIT_TOLERANCE_EXCEEDED", message: "c" },
  ]);
  expect(meiWarnings(undefined)).toEqual([]);
  expect(isMeiWarningCode("MEI_LIMIT_EXCEEDED")).toBe(true);
  expect(isMeiWarningCode("OTHER")).toBe(false);
  expect(isMeiWarningCode(undefined)).toBe(false);
});

const fetchMock = vi.fn<typeof fetch>();
const context = (route: string) => ({
  params: Promise.resolve({ path: ["v1", ...route.split("/")] }),
});
beforeEach(() => {
  vi.stubEnv("APP_ORIGIN", "http://localhost:4000");
  vi.stubEnv("API_BASE_URL", "http://localhost:3000");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("forwards the MEI limit routes with their methods only", async () => {
  fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }));
  const headers = {
    Origin: "http://localhost:4000",
    "sec-fetch-site": "same-origin",
    "Content-Type": "application/json",
  };
  const handlers = { GET, POST, PUT };
  const call = (method: keyof typeof handlers, route: string) =>
    handlers[method](
      new NextRequest(`http://localhost:4000/api/proxy/v1/${route}`, {
        method,
        headers,
        body: method === "GET" ? undefined : "{}",
      }),
      context(route),
    );
  for (const [method, route] of [
    ["GET", "companies/c1/mei-limit"],
    ["PUT", "companies/c1/mei-limit/manual-revenue"],
  ] as const)
    expect((await call(method, route)).status, `${method} ${route}`).toBe(200);
  fetchMock.mockClear();
  expect((await call("PUT", "companies/c1/mei-limit")).status).toBe(404);
  expect(
    (await call("GET", "companies/c1/mei-limit/manual-revenue")).status,
  ).toBe(404);
  expect(fetchMock).not.toHaveBeenCalled();
});
