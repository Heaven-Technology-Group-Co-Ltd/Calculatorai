import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UiTranslationKey } from "@/lib/translations";
import { ClientApiError } from "@/lib/api-client";
import { forgotPasswordError, LoginClient } from "./LoginClient";

const mockLocale = vi.hoisted(() => ({ lang: "en" as "en" | "th" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null, isPending: false }) } }));
vi.mock("@/lib/LanguageContext", async () => {
  const { uiTranslations } = await import("@/lib/translations");
  return { useLanguage: () => ({
    language: mockLocale.lang,
    t: (key: UiTranslationKey) => uiTranslations[key][mockLocale.lang],
  }) };
});

describe("forgot password errors", () => {
  it("shows the server error for a rejected request", () => {
    expect(forgotPasswordError(new ClientApiError("Please retry in a minute", 429, "RATE_LIMITED"), "en")).toBe("Please retry in a minute");
  });
  it("distinguishes an offline transport failure", () => {
    expect(forgotPasswordError(new TypeError("Failed to fetch"), "en")).toBe("Network error. Unable to reach server.");
  });
});

describe("sign-in form semantics", () => {
  it.each([
    ["en", "Sign In", "Show password"],
    ["th", "เข้าสู่ระบบ", "แสดงรหัสผ่าน"],
  ] as const)("renders a heading and localized password toggle in %s", (lang, title, show) => {
    mockLocale.lang = lang;
    const html = renderToStaticMarkup(<LoginClient />);
    expect(html).toContain("<h1");
    expect(html).toContain(title);
    expect(html).toContain(`aria-label="${show}"`);
    expect(html).toMatch(/autocomplete="current-password"/i);
  });
});
