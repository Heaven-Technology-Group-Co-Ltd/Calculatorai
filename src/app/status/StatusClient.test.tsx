import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const swr = vi.hoisted(() => ({
  status: undefined as unknown, history: undefined as unknown, isLoading: false, isValidating: false,
  mutateStatus: vi.fn(), mutateHistory: vi.fn(),
}));
vi.mock("swr", () => ({ default: (key: string) => key === "/api/status"
  ? { data: swr.status, error: undefined, isLoading: swr.isLoading, isValidating: swr.isValidating, mutate: swr.mutateStatus }
  : { data: swr.history, error: undefined, isValidating: swr.isValidating, mutate: swr.mutateHistory } }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: "en" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/link", () => ({ default: ({ children, ...rest }: Record<string, unknown>) => <a {...rest}>{children as React.ReactNode}</a> }));
import { StatusClient, getSnapshotAgeSeconds } from "./StatusClient";

const now = Date.now();
const checks = Object.fromEntries(["supabase", "stripe", "smtp", "nextjs"].map((k) => [k, { status: "ok", latencyMs: 10 }]));
const baseStats = { uptimePct: 100, avgLatencyMs: 10, checks: 10, incidents: 0, services: {} };

describe("StatusClient loading and stale states", () => {
  beforeEach(() => {
    swr.status = undefined; swr.history = undefined; swr.isLoading = false; swr.isValidating = false;
    swr.mutateStatus.mockReset().mockResolvedValue(undefined);
    swr.mutateHistory.mockReset().mockResolvedValue(undefined);
  });

  it("renders an initial skeleton with 4 service and 3 KPI placeholders while loading", () => {
    swr.isLoading = true;
    const html = renderToStaticMarkup(<StatusClient />);
    expect(html).toContain('data-testid="status-skeleton"');
    const skeleton = html.slice(html.indexOf('data-testid="status-skeleton"'), html.indexOf('data-testid="status-skeleton"') + 3000);
    expect((skeleton.match(/skeletonLine/g) ?? []).length).toBeGreaterThanOrEqual(7);
    expect(html).not.toContain("All Systems Operational");
  });

  it("computes snapshot age from the server clock and the provided now", () => {
    const observedAt = new Date(now - 12_000).toISOString();
    expect(getSnapshotAgeSeconds(observedAt, now)).toBe(12);
    expect(getSnapshotAgeSeconds(observedAt, null)).toBeNull();
    expect(getSnapshotAgeSeconds("not-a-date", now)).toBeNull();
    expect(getSnapshotAgeSeconds(undefined, now)).toBeNull();
  });

  it("renders the snapshot age only after the client clock is known", () => {
    swr.status = { status: "operational", maintenanceMode: false, maintenanceMessage: null, checks, stats: { "24h": baseStats, "7d": baseStats, "30d": baseStats }, totalLatencyMs: 20, timestamp: new Date(now).toISOString(), observedAt: new Date(now - 12_000).toISOString(), stale: false };
    const html = renderToStaticMarkup(<StatusClient />);
    expect(html).not.toContain("snapshot ");
    expect(html).not.toContain("Status data may be stale");
  });

  it("warns when the snapshot is stale", () => {
    swr.status = { status: "operational", maintenanceMode: false, maintenanceMessage: null, checks, stats: { "24h": baseStats, "7d": baseStats, "30d": baseStats }, totalLatencyMs: 20, timestamp: new Date(now).toISOString(), observedAt: new Date(now - 600_000).toISOString(), stale: true };
    const html = renderToStaticMarkup(<StatusClient />);
    expect(html).toContain("Status data may be stale");
  });

  it("keeps the Refresh button clickable while validating and never marks it disabled", () => {
    swr.status = { status: "operational", maintenanceMode: false, maintenanceMessage: null, checks, stats: { "24h": baseStats, "7d": baseStats, "30d": baseStats }, totalLatencyMs: 20, timestamp: new Date(now).toISOString(), observedAt: new Date(now - 12_000).toISOString(), stale: false };
    swr.isValidating = true;
    const html = renderToStaticMarkup(<StatusClient />);
    expect(html).not.toMatch(/aria-disabled="true"/);
    expect(html).not.toMatch(/\bdisabled=""/);
    expect(html).toMatch(/aria-busy="true"/);
  });

  it("returns the button to an idle state between validations (no latched disabled state)", () => {
    swr.status = { status: "operational", maintenanceMode: false, maintenanceMessage: null, checks, stats: { "24h": baseStats, "7d": baseStats, "30d": baseStats }, totalLatencyMs: 20, timestamp: new Date(now).toISOString(), observedAt: new Date(now - 12_000).toISOString(), stale: false };
    swr.isValidating = false;
    const html = renderToStaticMarkup(<StatusClient />);
    expect(html).toMatch(/aria-busy="false"/);
    expect(html).not.toMatch(/\bdisabled=""/);
    expect(html).not.toMatch(/aria-disabled="true"/);
    expect(html).toContain('aria-label="Refresh status"');
  });
});
