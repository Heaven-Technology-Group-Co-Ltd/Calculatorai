import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getFormulaById } from "@/lib/formulas/registry";
import { FormulaCard } from "./FormulaCard";

describe("formula fields and results", () => {
  it("associates unique labels and unit descriptions when the same card is rendered twice", () => {
    const formula = getFormulaById("geo_sq")!;
    const markup = renderToStaticMarkup(<><FormulaCard formula={formula} lang="en" initialInputs={{}} />
      <FormulaCard formula={formula} lang="en" initialInputs={{}} /></>);
    const ids = Array.from(markup.matchAll(/<label for="([^"]+)"/g), m => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(markup).toContain(`<input id="${id}"`);
      expect(markup).toContain(`aria-describedby="${id}-unit"`);
      expect(markup).toContain(`id="${id}-unit"`);
    }
    expect(markup.match(/role="status" aria-atomic="true"/g)).toHaveLength(2);
    expect(markup.match(/type="submit"/g)).toHaveLength(2);
  });
});
