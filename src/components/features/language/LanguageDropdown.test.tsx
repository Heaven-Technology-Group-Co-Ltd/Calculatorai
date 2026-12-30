import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LanguageDropdown } from "./LanguageDropdown";
import { PageLanguageNotice } from "./PageLanguageNotice";

function cssBlock(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`Missing block ${selector}`);
  return source.slice(start, source.indexOf("}", start));
}
function luminance(hex: string) {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(hexA: string, hexB: string) {
  const [hi, lo] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

it("uses an opaque menu surface with a solid border and modal-layer shadow", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const menu = cssBlock(css, ".lang-dropdown-menu");
  expect(menu).toContain("background: var(--surface-opaque)");
  expect(menu).toContain("border: 1px solid var(--border-gold)");
  expect(menu).toContain("box-shadow: var(--shadow-lg)");
  expect(menu).toContain("z-index: var(--z-modal)");
  const tokens = cssBlock(css, ":root");
  expect(tokens).toMatch(/--surface-opaque:\s*#[0-9a-fA-F]{6};/);
  expect(menu).not.toMatch(/rgba?\(/);
  const item = cssBlock(css, ".lang-dropdown-item");
  expect(item).toContain("background: var(--surface-opaque)");
  const hover = cssBlock(css, ".lang-dropdown-item:hover");
  expect(hover).not.toMatch(/rgba?\(/);
  expect(css).toMatch(/@media \(pointer: coarse\), \(max-width: 900px\)\s*\{\s*\.lang-dropdown-item \{[^}]*min-height: var\(--tap-target-mobile\)/);
});

it("keeps option text at >= 4.5:1 contrast on the opaque menu surface", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const tokens = cssBlock(css, ":root");
  const surface = tokens.match(/--surface-opaque:\s*(#[0-9a-fA-F]{6})/)?.[1] ?? "#2F3D44";
  const primary = tokens.match(/--primary:\s*(#[0-9a-fA-F]{6})/)?.[1] ?? "#E8B896";
  const text = tokens.match(/--text:\s*(#[0-9a-fA-F]{6})/)?.[1] ?? "#F2E6DA";
  expect(contrast(primary, surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
});

it("uses names in their own language and does not create five Tab stops", () => {
  const markup = renderToStaticMarkup(<LanguageDropdown lang="jp" setLang={() => {}} showLangMenu setShowLangMenu={() => {}} isHidden={false} />);
  expect(markup).toContain('aria-label="言語: 日本語"');
  expect(markup).toMatch(/aria-selected="true" tabindex="-1" lang="ja"[^>]*><span>日本語/);
  expect(markup.match(/tabindex="-1"/g)).toHaveLength(5);
  expect(markup).toContain('lang="zh"');
});

it.each([["jp", "ja"], ["ch", "zh"], ["ko", "ko"]] as const)("announces the English fallback in %s", (choice, tag) => {
  expect(renderToStaticMarkup(<PageLanguageNotice language={choice} />)).toContain(`lang="${tag}"`);
});

it.each(["en", "th"] as const)("omits the fallback notice for %s", (choice) => {
  expect(renderToStaticMarkup(<PageLanguageNotice language={choice} />)).toBe("");
});
