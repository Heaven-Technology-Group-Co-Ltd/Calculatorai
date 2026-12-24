import { describe, it, expect } from "vitest";
import { encodeHistoryPayload, decodeHistoryExpression } from "./history-payload";

const sample = { calcId: "geo_sq", calcTitle: "Square Area", inputs: { s: "5" }, result: "25 sq. units", unit: "sq. units" };

describe("history-payload", () => {
  it("roundtrips a payload through encode/decode", () => {
    expect(decodeHistoryExpression(encodeHistoryPayload(sample))).toEqual(sample);
  });
  it("rejects plain-string legacy rows", () => {
    expect(decodeHistoryExpression("2 + 2 = 4")).toBeNull();
    expect(decodeHistoryExpression(null)).toBeNull();
    expect(decodeHistoryExpression(undefined)).toBeNull();
    expect(decodeHistoryExpression(42)).toBeNull();
  });
  it("rejects JSON with wrong shape", () => {
    expect(decodeHistoryExpression(JSON.stringify({ foo: 1 }))).toBeNull();
  });
  it("roundtrips multi-result entries and keeps legacy payloads without results", () => {
    const multi = {
      ...sample,
      calcId: "trig_sin",
      calcTitle: "Trigonometry",
      result: "0.5",
      results: [
        { key: "sin", label: "sin θ", value: "0.5", unit: "" },
        { key: "cos", label: "cos θ", value: "0.866025", unit: "" },
        { key: "tan", label: "tan θ", value: "0.57735", unit: "" },
      ],
    };
    expect(decodeHistoryExpression(encodeHistoryPayload(multi))).toEqual(multi);
    const legacy = decodeHistoryExpression(JSON.stringify(sample));
    expect(legacy).toEqual(sample);
    expect(legacy?.results).toBeUndefined();
  });
  it("ignores malformed or empty results arrays instead of failing the payload", () => {
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: [] }))?.results).toBeUndefined();
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: "x" }))?.results).toBeUndefined();
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: [{ key: "a" }] }))?.results).toBeUndefined();
  });
});
