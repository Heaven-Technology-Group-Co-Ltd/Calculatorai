import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AppShell } from "../AppShell";
import { Sidebar } from "../Sidebar";
import { departments } from "@/lib/math-data";
import { LanguageProvider } from "@/lib/LanguageContext";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth-client", () => ({ authClient: { useSession: () => ({ data: null, isPending: false }), signOut: vi.fn() } }));

describe("Wave 4 navigation semantics", () => {
  it("marks the active sidebar level filter with aria-pressed", () => {
    const markup = renderToStaticMarkup(<Sidebar lang="en" activeLevel="all" setActiveLevel={vi.fn()} activeDepartment="all" setActiveDepartment={vi.fn()} departments={departments} onShowHistory={vi.fn()} onShowInfo={vi.fn()} onCloseSidebar={vi.fn()} isMobile={false} panelId="p" isOpen historyCount={0} onClearHistory={vi.fn()} />);
    expect(markup).toContain('aria-pressed="true"');
  });

  it("renders the desktop breadcrumb as a clickable home reset button", () => {
    const markup = renderToStaticMarkup(<LanguageProvider><AppShell /></LanguageProvider>);
    expect(markup).toContain('class="topbar-breadcrumb"');
    expect(markup).toContain('title="Home"');
  });

  it("gives every sidebar nav label a full-text title even when the sidebar is expanded", () => {
    const markup = renderToStaticMarkup(<Sidebar lang="en" activeLevel="all" setActiveLevel={vi.fn()} activeDepartment="all" setActiveDepartment={vi.fn()} departments={departments} onShowHistory={vi.fn()} onShowInfo={vi.fn()} onCloseSidebar={vi.fn()} isMobile={false} panelId="p" isOpen historyCount={0} onClearHistory={vi.fn()} />);
    const labels = [...markup.matchAll(/<span class="navLabel"> ([^<]+)<\/span>/g)].map((m) => m[1].trim());
    expect(labels.length).toBeGreaterThan(5);
    for (const label of labels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      expect(markup).toMatch(new RegExp(`title="${escaped}"`));
    }
  });

  it("gives the section headings a title for the truncated label", () => {
    const markup = renderToStaticMarkup(<Sidebar lang="en" activeLevel="all" setActiveLevel={vi.fn()} activeDepartment="all" setActiveDepartment={vi.fn()} departments={departments} onShowHistory={vi.fn()} onShowInfo={vi.fn()} onCloseSidebar={vi.fn()} isMobile={false} panelId="p" isOpen historyCount={0} onClearHistory={vi.fn()} />);
    expect(markup).toMatch(/title="EDUCATION LEVEL"/);
    expect(markup).toMatch(/title="DEPARTMENTS"/);
  });
});
