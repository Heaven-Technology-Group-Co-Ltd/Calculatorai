import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "../Sidebar";
import { AppShell } from "../AppShell";
import { DashboardShell } from "../dashboard/DashboardShell";
import { DashboardProvider } from "../dashboard/DashboardProvider";
import { LanguageProvider } from "@/lib/LanguageContext";
import { departments } from "@/lib/math-data";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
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
