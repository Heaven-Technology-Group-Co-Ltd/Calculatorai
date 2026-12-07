import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ADMIN_CONTROL_ACTIONS, buildAdminCanonicalPayload } from "./admin-control";

describe("admin control contract", () => {
  it("preserves delimiters, spaces and Unicode in the signed caller payload", () => {
    expect(buildAdminCanonicalPayload("1700000000001", "42", '{"ข้อความ":" a:b "}', "A: B โลก"))
      .toBe(JSON.stringify(["1700000000001", "42", "A: B โลก", '{"ข้อความ":" a:b "}']));
  });
  it("pins the canonical bytes and HMAC digest", () => {
    const canonical = '["1700000000000","123","a#1","{\\"action\\":\\"ping\\"}"]';
    expect(buildAdminCanonicalPayload("1700000000000", "123", '{"action":"ping"}', "a#1")).toBe(canonical);
    expect(createHmac("sha256", "test-secret-batch2").update(canonical).digest("hex")).toBe("2da04f732f2dc07731af7add2860aa2569cf742e8bb1bad80040765cfbeff1fe");
    expect(ADMIN_CONTROL_ACTIONS).toEqual(["get_stats", "toggle_maintenance", "broadcast"]);
  });
});
