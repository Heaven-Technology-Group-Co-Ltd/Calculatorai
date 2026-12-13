import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formulas } from "@/lib/formulas/registry";
import { HomeHero } from "./HomeHero";
import { FormulaGrid } from "./formulas/FormulaGrid";

describe("calculator search recovery", () => {
  it.each([
    ["en", "Search formulas", "1 formula found", "Remove filter: University", "Clear search"],
    ["th", "ค้นหาสูตร", "พบ 1 สูตร", "ล้างตัวกรอง University", "ล้างการค้นหา"],
  ] as const)("renders one named result status and named controls in %s", (lang, label, count, filter, clear) => {
    const markup = renderToStaticMarkup(<HomeHero lang={lang} searchQuery="Square Area"
      setSearchQuery={() => {}} formulaCount={1} inputRef={React.createRef()}
      activeFilters={[{ id: "level", label: "University", remove: () => {} }]}
      clearFilters={() => {}}
    />);
    expect(markup.match(/role="status"/g)).toHaveLength(1);
    expect(markup).toContain(count);
    expect(markup).toContain(`<strong>${formulas.length}</strong> ${lang === "th" ? "สูตรในคลัง" : "formulas in the catalog"}`);
    expect(markup).not.toContain("99.9%");
    for (const name of [label, filter, clear]) expect(markup).toContain(`aria-label="${name}"`);
    expect(markup).not.toContain("Search formulas, levels");
  });

  it("has a caller-supplied recovery action when the grid is empty", () => {
    const markup = renderToStaticMarkup(<FormulaGrid formulas={[]} lang="en"
      emptyAction={<button type="button">Clear search and filters</button>}
    />);
    expect(markup).toContain("No formulas found");
    expect(markup).toContain('<button type="button">Clear search and filters</button>');
  });
});
