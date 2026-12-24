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

  it.each([
    [1e-8, "1e-8"],
    [-1e-8, "-1e-8"],
    [0.0001 ** 2, "1e-8"],
    [5e-7, "5e-7"],
    [0, "0"],
    [-0, "0"],
    [0.001, "0.001"],
    [1234.5, "1,234.5"],
  ])("formats %s as %j without rounding to zero", (value, expected) => {
    expect(formatNum(value)).toBe(expected);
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

  it("rejects NPV at r = -100% or lower instead of returning NaN or Infinity", () => {
    expect(parseOf("biz_npv", { c0: "1000", r: "-100", c1: "1100", c2: "0", c3: "0" }))
      .toMatchObject({ error: ERR.invalidInput, invalidFields: ["r"] });
    expect(parseOf("biz_npv", { c0: "1000", r: "-200", c1: "1100", c2: "0", c3: "0" }))
      .toMatchObject({ error: ERR.invalidInput, invalidFields: ["r"] });
    expect(parseOf("fi_npv", { Ct: "121", r: "-100", t: "2", C0: "100" }))
      .toMatchObject({ error: ERR.invalidInput, invalidFields: ["r"] });
    expect(parseOf("fi_npv", { Ct: "121", r: "-200", t: "2", C0: "100" }))
      .toMatchObject({ error: ERR.invalidInput, invalidFields: ["r"] });
  });

  it("accepts a slightly negative NPV rate above -100%", () => {
    expect(parseOf("biz_npv", { c0: "1000", r: "-99.9", c1: "1100", c2: "0", c3: "0" })).toMatchObject({ error: null });
    expect(parseOf("fi_npv", { Ct: "121", r: "-99.9", t: "2", C0: "100" })).toMatchObject({ error: null });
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

describe("F-04/F-06 geometry, physics, and math guards", () => {
  const fx = {
    "geo_sq": { ok: { s: "7" }, bad: [{ s: "-1" }, { s: "0-2" }] },
    "geo_rect": { ok: { l: "7", w: "3" }, bad: [{ l: "7", w: "-1" }, { l: "-1", w: "3" }] },
    "geo_rect_perim": { ok: { l: "7", w: "3" }, bad: [{ l: "-1" }, { w: "-1" }] },
    "geo_tri": { ok: { b: "6", h: "4" }, bad: [{ h: "-1" }, { b: "-6" }] },
    "geo_circle": { ok: { r: "2" }, bad: [{ r: "-1" }] },
    "geo_circ_perim": { ok: { r: "2" }, bad: [{ r: "-1" }] },
    "geo_cube_vol": { ok: { s: "3" }, bad: [{ s: "-1" }] },
    "pyth_c": { ok: { a: "3", b: "4" }, bad: [{ a: "-3" }, { b: "-4" }] },
    "ce_euler_buckling": { ok: { e: "4", i: "1", le: "2" }, bad: [{ le: "-2" }, { e: "-4" }, { i: "-1" }] },
    "ce_concrete_mix": { ok: { wc: "0.5", cement: "100", fa_ratio: "2", ca_ratio: "3" }, bad: [{ wc: "-0.5" }, { cement: "-1" }, { fa_ratio: "-1" }, { ca_ratio: "-1" }] },
    "ce_moment_inertia": { ok: { b: "2", h: "3" }, bad: [{ h: "-3" }, { b: "-2" }] },
    "ae_lift": { ok: { rho: "2", v: "10", S: "3", CL: "0.5" }, bad: [{ rho: "-2" }, { rho: "0" }, { v: "-1" }, { S: "-1" }] },
    "che_reynolds": { ok: { rho: "1000", v: "2", D: "0.1", mu: "0.001" }, bad: [{ rho: "-1000" }, { mu: "0" }, { v: "-2" }] },
    "me_stress_strain": { ok: { F: "-500", A: "2" }, bad: [{ A: "0" }, { A: "-1" }] },
    "ee_ohms_law": { ok: { I: "2", R: "3" }, bad: [{ R: "-3" }] },
    "cs_binary_search": { ok: { n: "8" }, bad: [{ n: "-8" }] },
    "ch_molarity": { ok: { mol: "2", L: "4" }, bad: [{ mol: "-2" }, { L: "-4" }] },
    "env_dilution": { ok: { C1: "2", V1: "3", C2: "1" }, bad: [{ C1: "-2" }, { V1: "-3" }, { C2: "-1" }] },
    "ed_gpa": { ok: { totalGP: "18", totalCredits: "6" }, bad: [{ totalCredits: "-1" }, { totalGP: "-1" }, { totalGP: "90", totalCredits: "6" }] },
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

  it("accepts zero dimensions as degenerate but non-negative", () => {
    expect(parseOf("geo_sq", { s: "0" })).toMatchObject({ parsed: { s: 0 }, error: null });
  });

  it("derivative of a constant is 0 even at x = 0", () => {
    expect(getFormulaById("deriv_power")!.fn({ c: 2, n: 0, x: 0 })).toBe(0);
    expect(getFormulaById("deriv_power")!.fn({ c: 2, n: 3, x: 2 })).toBe(24);
  });

  it("tan near 90 degrees stays finite and is undefined only at the pole", () => {
    const near = getFormulaById("trig_sin")!.fn({ deg: 89.99999999999 }) as Record<string, number>;
    expect(Number.isFinite(near.tan)).toBe(true);
    for (const deg of [90, 270, -90, 450]) {
      const pole = getFormulaById("trig_sin")!.fn({ deg }) as Record<string, number>;
      expect(Number.isNaN(pole.tan), `deg ${deg}`).toBe(true);
    }
  });

  it("keeps directional force and loss-making ROI valid", () => {
    expect(parseOf("ph_newton2", { m: "2", a: "-3" })).toMatchObject({ error: null });
    expect(getFormulaById("ph_newton2")!.fn({ m: 2, a: -3 })).toBe(-6);
    expect(parseOf("ba_roi", { gain: "50", cost: "100" })).toMatchObject({ error: null });
    expect(getFormulaById("ba_roi")!.fn({ gain: 50, cost: 100 })).toBe(-50);
  });
});

describe("F-04/F-05/F-06 per-formula domain guards", () => {
  const fx = {
    "biz_compound_interest": { ok: { p: "1000", r: "10", n: "1", t: "2" }, bad: [{ n: "-1" }, { p: "-1" }, { t: "-1" }, { r: "-1" }] },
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

  it("guards mp_dosage to positive weight and dose", () => {
    expect(parseOf("mp_dosage", { mg_per_kg: "5", weight: "20" })).toMatchObject({ parsed: { mg_per_kg: 5, weight: 20 }, error: null });
    expect(parseOf("mp_dosage", { mg_per_kg: "5", weight: "0" })).toMatchObject({ error: ERR.divByZero, invalidFields: ["weight"] });
    expect(parseOf("mp_dosage", { mg_per_kg: "0", weight: "20" })).toMatchObject({ error: ERR.divByZero, invalidFields: ["mg_per_kg"] });
    expect(parseOf("mp_dosage", { mg_per_kg: "-5", weight: "20" })).toMatchObject({ error: ERR.invalidInput, invalidFields: ["mg_per_kg"] });
  });
});

describe("A1 guard parsing never fails open", () => {
  const vars = [
    { id: "a", label: { th: "a", en: "a", jp: "a", ch: "a", ko: "a" } },
    { id: "b", label: { th: "b", en: "b", jp: "b", ch: "b", ko: "b" } },
  ];
  it.each(["a>", ">0", "a> ", " >0", "a>= ", "><0", "a>0>x"])("rejects unparseable guard %j as invalidInput", (guard) => {
    const result = validateInputs(vars, { a: "1", b: "2" }, ERR, [guard]);
    expect(result.error).toBe(ERR.invalidInput);
  });
  it("points to the identifiable field for a malformed comparison", () => {
    expect(validateInputs(vars, { a: "1", b: "2" }, ERR, ["a>"])).toMatchObject({ error: ERR.invalidInput, invalidFields: ["a"] });
    expect(validateInputs(vars, { a: "1", b: "2" }, ERR, ["a>0>"])).toMatchObject({ error: ERR.invalidInput, invalidFields: ["a"] });
  });
  it("rejects an empty side instead of treating it as zero", () => {
    expect(validateInputs(vars, { a: "0", b: "2" }, ERR, [">0"])).toMatchObject({ error: ERR.invalidInput });
    expect(validateInputs(vars, { a: "5", b: "2" }, ERR, ["a>"])).toMatchObject({ error: ERR.invalidInput });
  });
  it("rejects zero inputs for a>0 while accepting equality for >= and <= guards", () => {
    expect(validateInputs(vars, { a: "0", b: "2" }, ERR, ["a>=0", "a<=0"])).toMatchObject({ error: null });
    expect(validateInputs(vars, { a: "-0", b: "2" }, ERR, ["a>=0", "a<=0"])).toMatchObject({ error: null });
    expect(validateInputs(vars, { a: "3", b: "2" }, ERR, ["a>=3"])).toMatchObject({ error: null });
    expect(validateInputs(vars, { a: "3", b: "2" }, ERR, ["a<=3"])).toMatchObject({ error: null });
    expect(validateInputs(vars, { a: "3", b: "2" }, ERR, ["a<=2"])).toMatchObject({ error: ERR.invalidInput });
  });
  it("evaluates negative numeric right-hand sides", () => {
    expect(validateInputs(vars, { a: "-2", b: "2" }, ERR, ["a>-5"])).toMatchObject({ error: null });
    expect(validateInputs(vars, { a: "-6", b: "2" }, ERR, ["a>-5"])).toMatchObject({ error: ERR.invalidInput });
    expect(validateInputs(vars, { a: "-5", b: "2" }, ERR, ["a>=-5"])).toMatchObject({ error: null });
    expect(validateInputs(vars, { a: "-5", b: "2" }, ERR, ["a<-5"])).toMatchObject({ error: ERR.invalidInput });
    expect(validateInputs(vars, { a: "-5", b: "2" }, ERR, ["a<=-5"])).toMatchObject({ error: null });
  });

  it("every registry guard is a parseable comparison or zero guard", () => {
    const formulas = ["geo_sq", "geo_rect", "geo_rect_perim", "geo_tri", "geo_circle", "geo_circ_perim", "geo_cube_vol", "pyth_c", "linear_eq", "biz_compound_interest", "biz_breakeven", "biz_npv", "biz_elasticity", "biz_depreciation_sl", "ce_flexural_stress", "ce_euler_buckling", "ce_bernoulli", "ce_darcy_law", "ce_concrete_mix", "me_stress_strain", "ee_ohms_law", "cs_binary_search", "ce_moment_inertia", "che_reynolds", "ie_eoq", "ae_lift", "env_dilution", "ph_newton2", "ms_std_dev", "ch_molarity", "bg_pop_growth", "ba_roi", "ac_current_ratio", "fi_npv", "ps_gini", "py_zscore", "ed_gpa", "mp_dosage"];
    for (const id of formulas) {
      const f = getFormulaById(id)!;
      const values = Object.fromEntries(f.vars.map((v) => [v.id, "1"]));
      if (id === "biz_breakeven") { values.p = "2"; values.vc = "1"; }
      if (id === "biz_elasticity") { values.p2 = "2"; }
      const result = validateInputs(f.vars, values, ERR, f.chk);
      expect(result.error, `${id} guard ${JSON.stringify(f.chk)}`).toBeNull();
    }
  });
});

describe("A4 underflow and B decimal grammar", () => {
  it("treats a non-zero mantissa that underflows to 0 as outOfRange", () => {
    expect(parseOf("geo_sq", { s: "1e-999" })).toMatchObject({ error: ERR.outOfRange, invalidFields: ["s"] });
    expect(parseOf("geo_sq", { s: "-1e-999" })).toMatchObject({ error: ERR.outOfRange, invalidFields: ["s"] });
  });
  it("keeps a genuinely zero mantissa at 0", () => {
    expect(parseOf("geo_sq", { s: "0e999" })).toMatchObject({ parsed: { s: 0 }, error: null });
    expect(parseOf("geo_sq", { s: "0" })).toMatchObject({ parsed: { s: 0 }, error: null });
  });
  it("accepts a leading plus sign with thousands separators", () => {
    expect(Number(normalizeInput("+1,500"))).toBe(1500);
    expect(Number(normalizeInput("+1,234,567"))).toBe(1234567);
    expect(Number(normalizeInput("+1,5"))).toBe(1.5);
  });
  it("handles spaced fractions and a trailing decimal point", () => {
    expect(parseOf("geo_sq", { s: "1 / 2" })).toMatchObject({ parsed: { s: 0.5 }, error: null });
    expect(parseOf("geo_sq", { s: "1/2" })).toMatchObject({ parsed: { s: 0.5 }, error: null });
    expect(parseOf("geo_sq", { s: "5." })).toMatchObject({ parsed: { s: 5 }, error: null });
    expect(parseOf("geo_sq", { s: ".5" })).toMatchObject({ parsed: { s: 0.5 }, error: null });
  });
});

describe("A5 GPA scale and B guard boundaries", () => {
  it("accepts GPA at the 4.0 boundary and rejects above it", () => {
    expect(parseOf("ed_gpa", { totalGP: "24", totalCredits: "6" })).toMatchObject({ error: null });
    expect(parseOf("ed_gpa", { totalGP: "24.1", totalCredits: "6" })).toMatchObject({ error: ERR.invalidInput });
    expect(getFormulaById("ed_gpa")!.fn({ totalGP: 24, totalCredits: 6 })).toBe(4);
  });
  it("binary search requires n >= 1", () => {
    expect(parseOf("cs_binary_search", { n: "1" })).toMatchObject({ error: null });
    expect(parseOf("cs_binary_search", { n: "0" })).toMatchObject({ error: ERR.invalidInput, invalidFields: ["n"] });
    expect(parseOf("cs_binary_search", { n: "-1" })).toMatchObject({ error: ERR.invalidInput, invalidFields: ["n"] });
  });
  it("compound interest rejects a negative rate and accepts zero", () => {
    expect(parseOf("biz_compound_interest", { p: "1000", r: "0", n: "1", t: "2" })).toMatchObject({ error: null });
    expect(parseOf("biz_compound_interest", { p: "1000", r: "-1", n: "1", t: "2" })).toMatchObject({ error: ERR.invalidInput, invalidFields: ["r"] });
  });
});
