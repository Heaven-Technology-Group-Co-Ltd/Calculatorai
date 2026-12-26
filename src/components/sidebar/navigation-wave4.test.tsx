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
});
