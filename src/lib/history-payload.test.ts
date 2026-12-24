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
  it("caps results at 16 entries and drops the whole array when exceeded", () => {
    const sixteen = Array.from({ length: 16 }, (_, index) => ({ key: `k${index}`, label: `L${index}`, value: "1", unit: "" }));
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: sixteen }))?.results).toHaveLength(16);
    const hundred = Array.from({ length: 100 }, (_, index) => ({ key: `k${index}`, label: `L${index}`, value: "1", unit: "" }));
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: hundred }))?.results).toBeUndefined();
  });
  it("drops results when any field exceeds the API length limits", () => {
    const base = { key: "sin", label: "sin θ", value: "0.5", unit: "" };
    const too = (field: keyof typeof base, length: number) => decodeHistoryExpression(JSON.stringify({ ...sample, results: [{ ...base, [field]: "x".repeat(length) }] }));
    expect(too("key", 65)?.results).toBeUndefined();
    expect(too("label", 257)?.results).toBeUndefined();
    expect(too("value", 4097)?.results).toBeUndefined();
    expect(too("unit", 257)?.results).toBeUndefined();
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: [{ ...base, key: "" }] }))?.results).toBeUndefined();
    expect(decodeHistoryExpression(JSON.stringify({ ...sample, results: [{ ...base, key: "x".repeat(64), label: "x".repeat(256), value: "x".repeat(4096), unit: "x".repeat(256) }] }))?.results).toHaveLength(1);
  });
});
