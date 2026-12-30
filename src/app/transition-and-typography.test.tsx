import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Loading from "./loading";

function declarations(css: string, selector: string) {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`Missing block ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

describe("route-transition flash guard", () => {
  it("paints the document background on html before CSS modules arrive", () => {
    const html = declarations(readFileSync("src/app/globals.css", "utf8"), "html");
    expect(html).toContain("background: var(--bg)");
    expect(html).toContain("color-scheme: dark");
  });

  it("renders a full-viewport background while the next route loads instead of null", () => {
    const markup = renderToStaticMarkup(<Loading />);
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).toMatch(/class="_fill_[^"]*"/);
    const fillRule = declarations(readFileSync("src/app/loading.module.css", "utf8"), ".fill");
    expect(fillRule).toContain("min-height: 100svh");
    expect(fillRule).toContain("background: var(--bg)");
  });
});

describe("Thai heading breathing room", () => {
  const css = readFileSync("src/app/globals.css", "utf8");

  it("gives headings a line-height that fits Thai upper vowels and tone marks", () => {
    const rule = declarations(css, "h1, h2, h3, h4");
    const value = Number(rule.match(/line-height:\s*([\d.]+)/)?.[1]);
    expect(value).toBeGreaterThanOrEqual(1.35);
  });

  it("keeps the hero heading line-height comfortable on desktop and mobile", () => {
    const desktop = Number(declarations(css, ".hero h1").match(/line-height:\s*([\d.]+)/)?.[1]);
    expect(desktop).toBeGreaterThanOrEqual(1.35);
    expect(css).toMatch(/@media \(max-width: 640px\)\s*\{[\s\S]*?\.hero h1 \{ font-size: 22px; line-height: 1\.5; \}/);
  });

  it("uses word-boundary clamping instead of nowrap clipping for sidebar nav labels", () => {
    const label = declarations(css, ".navLabel");
    expect(label).not.toContain("white-space: nowrap");
    expect(label).toContain("-webkit-line-clamp: 2");
    expect(label).toContain("overflow-wrap: break-word");
    expect(label).toMatch(/line-height:\s*1\.45/);
  });
});
