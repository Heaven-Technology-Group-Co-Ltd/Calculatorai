import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hooks = vi.hoisted(() => ({
  revenue: {} as Record<string, unknown>,
  analytics: {} as Record<string, unknown>,
  stats: {} as Record<string, unknown>,
}));
vi.mock("../hooks/useRevenue", () => ({ useRevenue: () => hooks.revenue }));
vi.mock("../hooks/useAnalytics", () => ({ useAnalytics: () => hooks.analytics }));
vi.mock("../hooks/useDashboardStats", () => ({ useDashboardStats: () => hooks.stats }));
vi.mock("../i18n/useDashboardT", () => ({ useDashboardT: () => ({ t: (key: string) => key, locale: "en" }) }));
vi.mock("../ui/ScopeBadge", () => ({ ScopeBadge: () => null }));
import { RevenueChart } from "./RevenueChart";
import { ConversionFunnel } from "./ConversionFunnel";
import { TrafficAreaChart } from "./TrafficAreaChart";

const failed = () => ({ data: undefined, error: new Error("HTTP 500"), isLoading: false, mutate: vi.fn() });
const loading = () => ({ data: undefined, error: undefined, isLoading: true, mutate: vi.fn() });
const loaded = (data: unknown) => ({ data, error: undefined, isLoading: false, mutate: vi.fn() });

describe("dashboard widget success / empty / error separation", () => {
  beforeEach(() => {
    hooks.revenue = failed();
    hooks.analytics = failed();
    hooks.stats = failed();
  });

  it("RevenueChart: real error keeps ErrorState with retry", () => {
    const markup = renderToStaticMarkup(<RevenueChart />);
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("dashboard.error.loadFailed");
  });

  it("RevenueChart: HTTP 200 with no rows shows the polite empty state, never an error", () => {
    hooks.revenue = loaded({ revenue: 0, arpu: null, refunds: 0, monthlyRevenue: [] });
    const markup = renderToStaticMarkup(<RevenueChart />);
    expect(markup).not.toContain('role="alert"');
    expect(markup).toContain("dashboard.chart.monthlyRevenue.empty");
  });

  it("RevenueChart: real data renders values", () => {
    hooks.revenue = loaded({ revenue: 10, arpu: 5, refunds: 0, monthlyRevenue: [{ month: "2026-01", revenue: 10 }] });
    const markup = renderToStaticMarkup(<RevenueChart />);
    expect(markup).toContain("2026-01: $10");
    expect(markup).not.toContain("dashboard.chart.monthlyRevenue.empty");
  });

  it("ConversionFunnel: real error keeps ErrorState", () => {
    const markup = renderToStaticMarkup(<ConversionFunnel />);
    expect(markup).toContain('role="alert"');
  });

  it("ConversionFunnel: empty stage array shows empty state, not an error", () => {
    hooks.analytics = loaded([]);
    const markup = renderToStaticMarkup(<ConversionFunnel />);
    expect(markup).not.toContain('role="alert"');
    expect(markup).toContain("dashboard.funnel.empty");
  });

  it("ConversionFunnel: renders stages when data exists", () => {
    hooks.analytics = loaded([{ stage: "Visit", count: 4, percentage: 100 }]);
    const markup = renderToStaticMarkup(<ConversionFunnel />);
    expect(markup).toContain("Visit");
    expect(markup).toContain("100%");
  });

  it("TrafficAreaChart: a failing stats request is an error, not zero traffic", () => {
    const markup = renderToStaticMarkup(<TrafficAreaChart />);
    expect(markup).toContain('role="alert"');
  });

  it("TrafficAreaChart: a zero-traffic response is empty, not an error", () => {
    hooks.stats = loaded({ visitorChart: [] });
    const markup = renderToStaticMarkup(<TrafficAreaChart />);
    expect(markup).not.toContain('role="alert"');
    expect(markup).toContain("dashboard.chart.traffic.empty");
  });

  it("TrafficAreaChart: loading keeps the skeleton instead of empty or error", () => {
    hooks.stats = loading();
    const markup = renderToStaticMarkup(<TrafficAreaChart />);
    expect(markup).not.toContain('role="alert"');
    expect(markup).not.toContain("dashboard.chart.traffic.empty");
  });
});
