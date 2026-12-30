import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("../i18n/useDashboardT", () => ({ useDashboardT: () => ({ t: (key: string) => ({ "dashboard.error.retry": "Retry" } as Record<string, string>)[key] ?? key }) }));
import { ErrorState } from "./ErrorState";

describe("ErrorState", () => {
  it("names the failed block in the retry button label", () => {
    const markup = renderToStaticMarkup(<ErrorState message="Failed to load revenue" onRetry={() => {}} />);
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Failed to load revenue");
    expect(markup).toContain('aria-label="Retry: Failed to load revenue"');
  });
});
