import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProfileModal } from "./ProfileModal";

vi.mock("@/hooks/useDialog", () => ({ useDialog: () => ({ dialogRef: { current: null }, dialogProps: {} }) }));
const baseProps = { show: true, onClose: vi.fn(), onSignOut: vi.fn(), lang: "en" as const };
describe("account profile", () => {
  it("shows the account plan and admin link for an administrator", () => {
    const markup = renderToStaticMarkup(<ProfileModal {...baseProps} user={{ name: "Name", plan: "yearly", isAdmin: true }} />);
    expect(markup).toContain("Premium");
    expect(markup).toContain('href="/dashboard"');
  });
  it("does not show an admin link to other users", () => {
    const markup = renderToStaticMarkup(<ProfileModal {...baseProps} user={{ name: "Name", plan: "free", isAdmin: false }} />);
    expect(markup).toContain("Free");
    expect(markup).not.toContain('href="/dashboard"');
  });

  it("places the admin link in normal flow inside its own row (no absolute offset)", () => {
    const markup = renderToStaticMarkup(<ProfileModal {...baseProps} user={{ name: "Name", plan: "yearly", isAdmin: true }} />);
    const css = readFileSync("src/components/Sidebar.module.css", "utf8");
    const row = css.slice(css.indexOf(".profileAdminRow {"), css.indexOf("}", css.indexOf(".profileAdminRow {")));
    const link = css.slice(css.indexOf(".profileAdminLink {"), css.indexOf("}", css.indexOf(".profileAdminLink {")));
    expect(row).toContain("margin-top");
    expect(link).toContain("min-height: var(--control-md)");
    expect(link).not.toContain("position: absolute");
    expect(link).not.toMatch(/margin[^;]*-\d/);
    expect(markup).toMatch(/class="[^"]*profileAdminRow[^"]*"/);
    expect(markup.indexOf("profileAdminRow")).toBeGreaterThan(markup.indexOf("profileDetailList"));
    expect(markup.indexOf("profileAdminRow")).toBeLessThan(markup.indexOf("modalBtnRow"));
    expect(markup).toContain("profileAdminLink");
    expect(css).toMatch(/@media \(pointer: coarse\), \(max-width: 900px\)\s*\{\s*\.profileAdminLink \{ min-height: var\(--tap-target-mobile\); \}/);
  });

  it("keeps Escape close and dialog semantics wired through useDialog", () => {
    const markup = renderToStaticMarkup(<ProfileModal {...baseProps} user={{ name: "Name", plan: "free", isAdmin: true }} />);
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain("signOutConfirmBtn");
    expect(markup).toContain('aria-label="Close"');
  });
});
