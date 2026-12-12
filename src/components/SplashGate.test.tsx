import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Lang } from "@/types/locale";

const auth = vi.hoisted(() => ({
  data: null as { user: { id: string } } | null,
  isPending: false,
  lang: "en" as Lang,
}));

vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => auth } }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: auth.lang }) }));

import { SplashGate } from "./SplashGate";

const render = () => renderToStaticMarkup(<SplashGate><div>Calculator workspace</div></SplashGate>);

describe("first visit to Calculatorai", () => {
  it("announces the real session check without implying progress or offering an ambiguous action", () => {
    auth.data = null;
    auth.lang = "en";
    auth.isPending = true;
    const markup = render();
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Checking your sign-in status");
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain('href="/login"');
    expect(markup).not.toContain("Calculator workspace");
  });

  it("links signed-out visitors to sign-in and names the destination in the chosen locale", () => {
    auth.data = null;
    auth.lang = "th";
    auth.isPending = false;
    const markup = render();
    expect(markup).toContain('href="/login"');
    expect(markup).toContain("เข้าสู่ระบบเพื่อเริ่มคำนวณ");
    expect(markup).not.toContain("Calculator workspace");
    expect(markup).not.toContain('role="status"');
  });

  it("offers an enabled button immediately if a real session is already available", () => {
    auth.data = { user: { id: "fixture" } };
    auth.lang = "en";
    auth.isPending = true;
    const markup = render();
    expect(markup).toMatch(/<button[^>]*>Start calculating<\/button>/);
    expect(markup).not.toContain("disabled");
    expect(markup).not.toContain('href="/login"');
  });
});
