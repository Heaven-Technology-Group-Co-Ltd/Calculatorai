import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KpiCard } from "./KpiCard";

describe("KPI values", () => {
  it.each([NaN, Infinity, -Infinity])("uses a neutral value for %s", (value) => {
    const markup = renderToStaticMarkup(<KpiCard icon={null} label="Rate" value={value} format="percent" />);
    expect(markup).toContain("—");
    expect(markup).not.toContain("NaN");
    expect(markup).not.toContain("Infinity");
  });
});

describe("KPI trend colors", () => {
  it("applies the up trend class for rising metrics", () => {
    const markup = renderToStaticMarkup(<KpiCard icon={null} label="Users" value={10} trend={{ direction: "up", value: "+5%" }} />);
    expect(markup).toMatch(/kpiTrend_up/);
    expect(markup).not.toMatch(/kpiTrend_down/);
  });

  it("applies the down trend class for falling metrics", () => {
    const markup = renderToStaticMarkup(<KpiCard icon={null} label="Churn" value={10} trend={{ direction: "down", value: "-2%" }} />);
    expect(markup).toMatch(/kpiTrend_down/);
  });
});
