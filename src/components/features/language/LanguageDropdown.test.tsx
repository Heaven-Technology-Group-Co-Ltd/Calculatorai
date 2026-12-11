import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LanguageDropdown } from "./LanguageDropdown";
import { PageLanguageNotice } from "./PageLanguageNotice";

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
