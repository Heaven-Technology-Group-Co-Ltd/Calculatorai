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
    expect(parseOf("trig_sin", { deg: raw })).toMatchObject({ parsed: { deg: expected }, error: null });
  });

  it("reads 1/2 as one half instead of dropping the slash to 12", () => {
    expect(parseOf("geo_sq", { s: "1/2" })).toMatchObject({ parsed: { s: 0.5 }, error: null });
    expect(parseOf("trig_sin", { deg: "-1/4" })).toMatchObject({ parsed: { deg: -0.25 }, error: null });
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

  it("accepts a signed decimal where negative values are in domain", () => {
    expect(parseOf("trig_sin", { deg: "-2.5" })).toMatchObject({ parsed: { deg: -2.5 }, error: null });
  });
});

describe("F-04/F-05/F-06 per-formula domain guards", () => {
  const fx = {
    "biz_compound_interest": { ok: { p: "1000", r: "10", n: "1", t: "2" }, bad: [{ n: "-1" }, { p: "-1" }, { t: "-1" }] },
    "biz_breakeven": { ok: { fc: "100", p: "20", vc: "10" }, bad: [{ p: "5" }, { fc: "-1" }, { vc: "-1" }] },
    "ie_eoq": { ok: { D: "100", S: "5", H: "10" }, bad: [{ D: "-1" }, { S: "-1" }, { H: "-1" }] },
    "ms_std_dev": { ok: { sumSq: "8", N: "2" }, bad: [{ sumSq: "-1" }, { N: "-1" }] },
    "ps_gini": { ok: { A: "1", B: "3" }, bad: [{ A: "-1" }, { B: "-1" }, { A: "-1", B: "1" }] },
    "py_zscore": { ok: { x: "14", mu: "10", sigma: "2" }, bad: [{ sigma: "-2" }] },
  } as const;
  for (const [id, spec] of Object.entries(fx)) {
    it(`accepts a valid input and rejects out-of-domain inputs for ${id}`, () => {
      expect(parseOf(id, spec.ok as Record<string, string>)).toMatchObject({ error: null });
      for (const bad of spec.bad) {
        const result = parseOf(id, bad as Record<string, string>);
        expect(result.error, `${id} ${JSON.stringify(bad)}`).toBe(ERR.invalidInput);
      }
    });
  }

  it("Gini returns 0 for equal areas and rejects a zero total", () => {
    expect(parseOf("ps_gini", { A: "0", B: "3" })).toMatchObject({ parsed: { A: 0, B: 3 }, error: null });
    expect(parseOf("ps_gini", { A: "0", B: "0" })).toMatchObject({ error: ERR.divByZero });
  });

  it("keeps directional force, negative cash flow, and loss-making ROI valid", () => {
    expect(parseOf("ph_newton2", { m: "2", a: "-3" })).toMatchObject({ error: null });
    expect(parseOf("biz_npv", { c0: "1000", r: "10", c1: "-440", c2: "0", c3: "0" })).toMatchObject({ error: null });
    expect(parseOf("ba_roi", { gain: "50", cost: "100" })).toMatchObject({ parsed: { gain: 50, cost: 100 }, error: null });
  });

  it("rejects a negative PV modulus/area-like inputs only where domain requires it (group A)", () => {
    expect(parseOf("biz_depreciation_sl", { cost: "-1", salvage: "0", life: "5" }).error).toBe(ERR.invalidInput);
  });
});
