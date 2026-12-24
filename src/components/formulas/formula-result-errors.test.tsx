import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FormulaResult } from "@/types/formulas";

const state = vi.hoisted(() => ({
  active: null as { slots: unknown[]; index: number; updated: boolean; effects: (() => unknown)[] } | null,
  results: [] as FormulaResult[],
}));

vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof React>();
  return {
    ...react,
    useState<T>(initial: T | (() => T)) {
      const owner = state.active!;
      const slot = owner.index++;
      if (!(slot in owner.slots)) owner.slots[slot] = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (value: T | ((previous: T) => T)) => {
        const next = typeof value === "function" ? (value as (previous: T) => T)(owner.slots[slot] as T) : value;
        if (!Object.is(next, owner.slots[slot])) owner.updated = true;
        owner.slots[slot] = next;
      };
      return [owner.slots[slot], set];
    },
    useRef<T>(initial: T) {
      const owner = state.active!;
      const slot = owner.index++;
      return (owner.slots[slot] ??= { current: initial });
    },
    useEffect: (effect: () => unknown) => state.active!.effects.push(effect),
    useId: () => "result-error-card",
    useMemo: <T,>(compute: () => T) => compute(),
    useCallback: <T,>(callback: T) => callback,
  };
});

import { FormulaCard } from "./FormulaCard";
import { getFormulaById } from "@/lib/formulas/registry";

function host() {
  return { slots: [] as unknown[], index: 0, effects: [] as (() => unknown)[], updated: false };
}

function find(node: React.ReactNode, predicate: (node: React.ReactElement<Record<string, unknown>>) => boolean): React.ReactElement<Record<string, unknown>> {
  const scan = (value: React.ReactNode): React.ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(value)) {
      for (const child of value) {
        const found = scan(child);
        if (found) return found;
      }
    }
    if (!React.isValidElement<Record<string, unknown>>(value)) return;
    return predicate(value) ? value : scan(value.props.children as React.ReactNode);
  };
  const found = scan(node);
  if (!found) throw new Error("Expected element was not rendered");
  return found;
}

function openCard(formulaId: string) {
  const formula = getFormulaById(formulaId)!;
  const render = (FormulaCard as unknown as { type: (props: React.ComponentProps<typeof FormulaCard>) => React.ReactNode }).type;
  const slots = host();
  const renderCard = () => {
    state.active = slots;
    slots.index = 0;
    slots.effects = [];
    slots.updated = false;
    const tree = render({ formula, lang: "en", onResult: (result) => state.results.push(result) });
    for (const effect of slots.effects) effect();
    state.active = null;
    return tree;
  };
  const submit = (values: Record<string, string>) => {
    renderCard();
    const header = find(renderCard(), (element) => element.type === "button" && "aria-expanded" in element.props);
    (header.props.onClick as () => void)();
    for (const [id, value] of Object.entries(values)) {
      const input = find(renderCard(), (element) => element.type === "input" && element.props.id === `result-error-card-input-${id}`);
      (input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
    }
    const form = find(renderCard(), (element) => element.type === "form");
    (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault: vi.fn() });
    return renderCard();
  };
  return { submit, renderCard };
}

describe("FormulaCard finite result errors", () => {
  beforeEach(() => {
    state.results = [];
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn(), requestAnimationFrame: vi.fn(), cancelAnimationFrame: vi.fn() });
    vi.stubGlobal("document", { body: { style: {} } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows out-of-range and does not save overflow input as a result", () => {
    const card = openCard("geo_sq");
    const tree = card.submit({ s: "1e309" });
    const html = find(tree, (element) => element.props.role === "alert").props.children as React.ReactNode[];
    expect(JSON.stringify(html)).toContain("Value out of range");
    expect(state.results).toEqual([]);
  });

  it("shows result undefined for tan at 90 degrees and does not save a result", () => {
    const card = openCard("trig_sin");
    const tree = card.submit({ deg: "90" });
    const alert = find(tree, (element) => element.props.role === "alert");
    expect(JSON.stringify(alert.props.children)).toContain("Result is undefined");
    expect(state.results).toEqual([]);
  });

  it("shows div by zero for elasticity when price is unchanged", () => {
    const card = openCard("biz_elasticity");
    const tree = card.submit({ q1: "100", q2: "80", p1: "10", p2: "10" });
    const alert = find(tree, (element) => element.props.role === "alert");
    expect(JSON.stringify(alert.props.children)).toContain("Div by 0");
    expect(state.results).toEqual([]);
  });

  it("saves every named result and unit for a multi-result formula", () => {
    const card = openCard("trig_sin");
    card.submit({ deg: "30" });
    expect(state.results).toHaveLength(1);
    expect(state.results[0].result).toBe("0.5");
    expect(state.results[0].results).toEqual([
      { key: "sin", label: "sin θ", value: "0.5", unit: "" },
      { key: "cos", label: "cos θ", value: "0.866025", unit: "" },
      { key: "tan", label: "tan θ", value: "0.57735", unit: "" },
    ]);
  });

  it("carries the formula unit to every result of Bernoulli", () => {
    const card = openCard("ce_bernoulli");
    card.submit({ p1: "0", v1: "0", z1: "0", p2: "0", v2: "0", z2: "0", rho: "1000" });
    const results = state.results[0].results ?? [];
    expect(results.map((entry) => entry.key)).toEqual(["totalHead1", "totalHead2"]);
    expect(results.every((entry) => entry.unit === "m")).toBe(true);
  });

  it("shows the NPV scope note that the calculation sums Years 1-3 only", () => {
    const card = openCard("biz_npv");
    const tree = card.submit({ c0: "1000", r: "10", c1: "1100", c2: "0", c3: "0" });
    const scope = find(tree, (element) => element.props["data-testid"] === "formula-scope");
    expect(JSON.stringify(scope.props.children)).toContain("3 periods");
  });

  it("shows an educational disclaimer and computes a valid dosage", () => {
    const card = openCard("mp_dosage");
    const tree = card.submit({ mg_per_kg: "5", weight: "20" });
    const notice = find(tree, (element) => element.props["data-testid"] === "formula-disclaimer");
    expect(JSON.stringify(notice.props.children)).toContain("Educational example only");
    expect(state.results).toHaveLength(1);
    expect(state.results[0].result).toBe("100");
  });

  it("rejects zero or negative dosage inputs and saves nothing", () => {
    for (const values of [{ mg_per_kg: "5", weight: "0" }, { mg_per_kg: "0", weight: "20" }, { mg_per_kg: "-1", weight: "20" }]) {
      state.results = [];
      const card = openCard("mp_dosage");
      const tree = card.submit(values);
      expect(find(tree, (element) => element.props.role === "alert")).toBeDefined();
      expect(state.results).toEqual([]);
    }
  });
});
