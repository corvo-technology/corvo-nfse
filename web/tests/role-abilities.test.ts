import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ABILITIES } from "@/components/members/role-abilities";

// The table reads who has what from the API; this keeps its lines pointing at permissions that exist.
const source = readFileSync(resolve(__dirname, "../../api/src/modules/auth/domain/permission.ts"), "utf8");

describe("role abilities table", () => {
  it.each(ABILITIES.map(([, permission]) => permission))("%s is a permission of the API", (permission) => {
    expect(source).toContain(`| '${permission}'`);
  });
});
