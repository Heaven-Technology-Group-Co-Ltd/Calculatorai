import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageLanguageNotice } from "./PageLanguageNotice";

describe("PageLanguageNotice", () => {
  it.each([
    ["jp", "ja", "このページは現在、一時的に英語で表示されています。"],
    ["ch", "zh", "此页面暂时以英语显示。"],
    ["ko", "ko", "이 페이지는 일시적으로 영어로 표시됩니다."],
  ] as const)("explains the temporary fallback in %s", (language, tag, notice) => {
    const markup = renderToStaticMarkup(<PageLanguageNotice language={language} />);
    expect(markup).toContain(`lang="${tag}"`);
    expect(markup).toContain(notice);
    expect(markup).not.toContain('role="alert"');
  });

  it.each(["th", "en"] as const)("does not show a fallback notice for %s", (language) => {
    expect(renderToStaticMarkup(<PageLanguageNotice language={language} />)).toBe("");
  });
});
