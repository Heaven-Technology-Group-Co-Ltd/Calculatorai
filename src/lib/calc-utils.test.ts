import { describe, expect, it } from "vitest";
import { formatNum, normalizeInput, resultFault, validateInputs } from "./calc-utils";
import { getFormulaById } from "./formulas/registry";

const ERR = { invalidInput: "invalid", divByZero: "div", outOfRange: "range" };

function parseOf(formulaId: string, inputs: Record<string, string>) {
  const f = getFormulaById(formulaId)!;
  return validateInputs(f.vars, inputs, ERR, f.chk);
}

describe("normalizeInput comma grammar", () => {
  it("parses 1,5 as the decimal 1.5", () => {
    expect(Number(normalizeInput("1,5"))).toBe(1.5);
  });

  it("parses 1,500 as the thousands 1500", () => {
    expect(Number(normalizeInput("1,500"))).toBe(1500);
  });

  it("parses 1,234,567 as 1234567", () => {
    expect(Number(normalizeInput("1,234,567"))).toBe(1234567);
  });

  it("rejects ambiguous mixed dot+comma 1.234,56 instead of guessing", () => {
    // European "1.234,56" (=1234.56) vs "1.23456" is not decidable without locale — reject.
    expect(parseOf("geo_sq", { s: "1.234,56" }).error).toBe(ERR.invalidInput);
  });
});

describe("formula results", () => {
  it("tan(90 deg) is undefined (NaN), not Infinity or a huge finite number", () => {
    const f = getFormulaById("trig_sin")!;
    const r = f.fn({ deg: 90 });
    const tan = (r as Record<string, number>).tan;
    expect(Number.isFinite(tan)).toBe(false);
    expect(Number.isNaN(tan)).toBe(true);
  });
});

describe("chk division-by-zero guards", () => {
  it("biz_breakeven with price == variable cost is rejected", () => {
    expect(parseOf("biz_breakeven", { fc: "100", p: "5", vc: "5" }).error).toBe(ERR.divByZero);
  });
});

describe("formatNum", () => {
  it("NaN renders as an em dash, not Infinity", () => {
    expect(formatNum(NaN)).toBe("—");
  });

  it("Infinity renders as Infinity", () => {
    expect(formatNum(Infinity)).toBe("Infinity");
  });

  it("negative Infinity keeps its sign instead of rendering as Infinity", () => {
    expect(formatNum(-Infinity)).toBe("-Infinity");
  });
});

describe("F-01 parser grammar", () => {
  it.each([
    ["-2.5", -2.5],
    [".5", 0.5],
    ["1,500", 1500],
    ["1,234,567", 1234567],
    ["1,5", 1.5],
    ["2e5", 200000],
    ["10^6", 1000000],
    ["2×10^5", 200000],
    ["−3", -3],
  ])("parses %j as %d", (raw, expected) => {
    expect(parseOf("geo_sq", { s: raw })).toMatchObject({ parsed: { s: expected }, error: null });
  });

  it("reads 1/2 as one half instead of dropping the slash to 12", () => {
    expect(parseOf("geo_sq", { s: "1/2" })).toMatchObject({ parsed: { s: 0.5 }, error: null });
    expect(parseOf("geo_sq", { s: "-1/4" })).toMatchObject({ parsed: { s: -0.25 }, error: null });
  });

  it("rejects a fraction with a zero denominator as division by zero", () => {
    expect(parseOf("geo_sq", { s: "1/0" })).toMatchObject({ error: ERR.divByZero, invalidFields: ["s"] });
  });

  it.each(["abc", "๒", "12abc", "1/", "1/2/3", "12 34", "50%", "10^"])("rejects malformed %j", (raw) => {
    expect(parseOf("geo_sq", { s: raw })).toMatchObject({ error: ERR.invalidInput, invalidFields: ["s"] });
  });
});

describe("F-02 finite input and result checks", () => {
  it.each(["1e309", "-1e309", "999e999"])("rejects overflowing input %j as out of range", (raw) => {
    expect(parseOf("geo_sq", { s: raw })).toMatchObject({ error: ERR.outOfRange, invalidFields: ["s"] });
  });

  it("separates undefined results (NaN) from overflow (Infinity)", () => {
    expect(resultFault(NaN)).toBe("undefinedResult");
    expect(resultFault(Infinity)).toBe("outOfRange");
    expect(resultFault(-Infinity)).toBe("outOfRange");
    expect(resultFault({ sin: 1, tan: NaN })).toBe("undefinedResult");
    expect(resultFault({ sin: 1, tan: 2 })).toBeNull();
    expect(resultFault(5)).toBeNull();
  });

  it("rejects elasticity when price did not change instead of dividing by zero", () => {
    expect(parseOf("biz_elasticity", { q1: "100", q2: "80", p1: "10", p2: "10" }))
      .toMatchObject({ error: ERR.divByZero, invalidFields: ["p2", "p1"] });
  });

  it("rejects NPV at r = -100% instead of returning NaN or Infinity", () => {
    expect(parseOf("biz_npv", { c0: "1000", r: "-100", c1: "1100", c2: "0", c3: "0" }))
      .toMatchObject({ error: ERR.divByZero, invalidFields: ["r"] });
    expect(parseOf("fi_npv", { Ct: "121", r: "-100", t: "2", C0: "100" }))
      .toMatchObject({ error: ERR.divByZero, invalidFields: ["r"] });
  });
});

describe("formula field errors", () => {
  it.each(["", "letters", "1.234,56"])("points to the field for an invalid value %j", (value) => {
    const result = parseOf("geo_sq", { s: value });
    expect(result).toMatchObject({ error: ERR.invalidInput, invalidFields: ["s"] });
  });

  it("points to both operands of a zero difference, but not unrelated inputs", () => {
    expect(parseOf("biz_breakeven", { fc: "100", p: "5", vc: "5" }))
      .toMatchObject({ error: ERR.divByZero, invalidFields: ["p", "vc"] });
  });

  it("accepts a signed decimal with no field error", () => {
    expect(parseOf("geo_sq", { s: "-2.5" })).toMatchObject({ parsed: { s: -2.5 }, error: null });
  });
});
