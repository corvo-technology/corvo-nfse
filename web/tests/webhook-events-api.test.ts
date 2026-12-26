import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WEBHOOK_EVENT_OPTIONS } from "@/lib/types";

// The API's public contract lists every event a webhook can subscribe to.
const contract = JSON.parse(readFileSync(resolve(__dirname, "../../docs/openapi/openapi.json"), "utf8"));
const apiEvents: string[] = contract.components.schemas.WebhookEventType.enum;

describe("webhook events in the form", () => {
  it("offers every event the API accepts, and only those", () => {
    expect(apiEvents.length).toBeGreaterThan(0);
    expect([...WEBHOOK_EVENT_OPTIONS.map((o) => o.value)].sort()).toEqual([...apiEvents].sort());
  });

  it("puts each event in the group that matches its prefix", () => {
    for (const { value, group } of WEBHOOK_EVENT_OPTIONS) expect(value.startsWith(`${group}.`)).toBe(true);
  });
});
