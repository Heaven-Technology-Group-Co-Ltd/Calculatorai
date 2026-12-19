import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UiTranslationKey } from "@/lib/translations";
import { ClientApiError } from "@/lib/api-client";
import { SignUpClient } from "@/components/signup/SignUpClient";
import { forgotPasswordError, LoginClient } from "./LoginClient";

const mockLocale = vi.hoisted(() => ({ lang: "en" as "en" | "th" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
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
    expect(forgotPasswordError(new ClientApiError("Please retry in a minute", 429, "RATE_LIMITED"))).toEqual({ key: "requestFailed", detail: "Please retry in a minute" });
  });
  it("distinguishes an offline transport failure", () => {
    expect(forgotPasswordError(new TypeError("Failed to fetch"))).toEqual({ key: "network", detail: null });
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
    expect(html.match(/<input[^>]*\brequired=""/g)).toHaveLength(2);
  });
});


describe("sign-up form semantics", () => {
  it.each([
    ["en", "Show password", "Enter the same password again."],
    ["th", "แสดงรหัสผ่าน", "พิมพ์รหัสผ่านเดิมอีกครั้ง"],
  ] as const)("exposes required fields, linked hints and the password toggle in %s", (lang, show, hint) => {
    mockLocale.lang = lang;
    const html = renderToStaticMarkup(<SignUpClient />);
    expect(html.match(/<input[^>]*\brequired=""/g)).toHaveLength(4);
    const passwordInputs = html.match(/<input[^>]*id="signup-(?:password|confirm)"[^>]*>/g);
    expect(passwordInputs).toHaveLength(2);
    for (const input of passwordInputs ?? []) {
      const hintId = input.match(/aria-describedby="([^"]+)"/)?.[1];
      expect(hintId).toBeTruthy();
      expect(html).toContain(`id="${hintId}"`);
    }
    expect(html).toContain(hint);
    expect(html).toContain(`aria-label="${show}"`);
  });
});
