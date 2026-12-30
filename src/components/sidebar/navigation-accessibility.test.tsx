import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "../Sidebar";
import { AppShell } from "../AppShell";
import { DashboardShell } from "../dashboard/DashboardShell";
import { DashboardProvider } from "../dashboard/DashboardProvider";
import { LanguageProvider } from "@/lib/LanguageContext";
import { departments } from "@/lib/math-data";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null, isPending: false }) } }));

const props: React.ComponentProps<typeof Sidebar> = {
  lang: "en", activeLevel: "all", setActiveLevel: vi.fn(), activeDepartment: "all", setActiveDepartment: vi.fn(),
  departments, onShowHistory: vi.fn(), onShowInfo: vi.fn(), onCloseSidebar: vi.fn(), isMobile: false,
  panelId: "test-calculator-menu", isOpen: false, historyCount: 0, onClearHistory: vi.fn(),
};

describe("responsive navigation accessibility", () => {
  it("makes the closed desktop calculator sidebar inert", () => {
    const markup = renderToStaticMarkup(<Sidebar {...props} />);
    expect(markup).toMatch(/<aside[^>]+id="test-calculator-menu"[^>]+inert=""/);
    const open = renderToStaticMarkup(<Sidebar {...props} isOpen />);
    expect(open).not.toMatch(/<aside[^>]+inert/);
  });

  it("uses a named and initially closed native dialog on mobile", () => {
    const markup = renderToStaticMarkup(<Sidebar {...props} isMobile />);
    expect(markup).toMatch(/<dialog[^>]+id="test-calculator-menu"[^>]+aria-label="Calculator navigation"/);
    expect(markup).not.toMatch(/<dialog[^>]+\sopen[ =>]/);
  });

  it("exposes a calculator skip target and an accurate trigger relationship", () => {
    const markup = renderToStaticMarkup(<LanguageProvider><AppShell /></LanguageProvider>);
    expect(markup).toContain('href="#calculator-main"');
    expect(markup).toMatch(/<main[^>]+id="calculator-main"[^>]+tabindex="-1"/);
    expect(markup).toContain('aria-controls="calculator-navigation" aria-expanded="true"');
  });

  it("uses a closed dashboard dialog and no keyboard-focusable overlay", () => {
    const markup = renderToStaticMarkup(<LanguageProvider><DashboardProvider>
      <DashboardShell>Dashboard fixture</DashboardShell>
    </DashboardProvider></LanguageProvider>);
    expect(markup).toMatch(/<dialog[^>]+id="dashboard-navigation"/);
    expect(markup).not.toMatch(/<dialog[^>]+\sopen[ =>]/);
    expect(markup).not.toContain('role="button"');
    expect(markup).toContain('aria-controls="dashboard-navigation" aria-expanded="false" aria-haspopup="dialog"');
  });
});

describe("dashboard date range accessibility", () => {
  const renderRange = () => renderToStaticMarkup(
    <LanguageProvider><DashboardProvider>
      <DashboardShell>Dashboard fixture</DashboardShell>
    </DashboardProvider></LanguageProvider>,
  );

  it("names the native selector and marks only the default preset selected", () => {
    const markup = renderRange();
    const select = markup.match(/<select\b[^>]*>[\s\S]*?<\/select>/)?.[0];
    expect(select).toMatch(/aria-label="(?:Date range|ช่วงวันที่)"/);
    expect(select?.match(/<option\b[^>]*value="[^"]+"/g)).toEqual([
      '<option value="7d"', '<option value="30d"', '<option value="90d"',
    ]);
    expect(select?.match(/<option\b[^>]*selected=""/g)).toEqual(['<option value="7d" selected=""']);
  });

  it("exposes one active preset to assistive technology in the desktop group", () => {
    const markup = renderRange();
    const range = markup.match(/<div[^>]*role="group" aria-label="(?:Date range|ช่วงวันที่)"[^>]*>[\s\S]*?<\/div>/)?.[0];
    expect(range?.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(range?.match(/aria-pressed="false"/g)).toHaveLength(2);
  });
});

describe("dashboard nav aria-current", () => {
  it("marks the active dashboard tab with aria-current", () => {
    const markup = renderToStaticMarkup(<LanguageProvider><DashboardProvider initialTab="users">
      <DashboardShell>Dashboard fixture</DashboardShell>
    </DashboardProvider></LanguageProvider>);
    const current = markup.match(/aria-current="page"/g) ?? [];
    expect(current.length).toBeGreaterThanOrEqual(1);
  });

  it("exposes full-text titles for dashboard nav items, page title and the admin user name", () => {
    const markup = renderToStaticMarkup(<LanguageProvider><DashboardProvider initialTab="users">
      <DashboardShell>Dashboard fixture</DashboardShell>
    </DashboardProvider></LanguageProvider>);
    expect(markup).toMatch(/<span[^>]*title="Users"[^>]*>Users<\/span>/);
    expect(markup).toMatch(/title="Overview"/);
    expect(markup.match(/title="Admin"/g)).toHaveLength(2);
  });
});
