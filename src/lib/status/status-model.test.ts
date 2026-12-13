import { describe, expect, it } from "vitest";
import { deriveStatusModel, SERVICES, type StatusData, type HistoryData } from "./status-model";

const status: StatusData = {
  status: "operational", maintenanceMode: false, maintenanceMessage: null,
  checks: Object.fromEntries(SERVICES.map((service) => [service, { status: "ok", latencyMs: 5 }])),
  stats: {} as StatusData["stats"], totalLatencyMs: 5, timestamp: "2026-11-27T00:00:00Z",
};

describe("status model", () => {
  it("counts the four actual services", () => {
    expect(deriveStatusModel(status, undefined, "24h")).toMatchObject({ healthyCount: 4, banner: "operational", incidents: [] });
  });
  it.each([["degraded", "degraded"], ["error", "outage"], ["unknown", "degraded"]] as const)("derives %s as %s", (checkStatus, banner) => {
    const snapshot: StatusData = { ...status, checks: { ...status.checks, smtp: { status: checkStatus, latencyMs: 1 } } };
    expect(deriveStatusModel(snapshot, undefined, "24h")).toMatchObject({ healthyCount: 3, banner, incidents: [{ service: "smtp" }] });
  });
  it("extracts history incidents and tolerates empty history", () => {
    const history: HistoryData = { service: "all", range: "24h", bucket: "hour", summary: {}, series: [{ start: "2026-11-27T00:00:00Z", services: { stripe: { checks: 2, uptimePct: 50, avgLatencyMs: 30, incidents: 1 } } }] };
    const model = deriveStatusModel(status, history, "24h");
    expect(model.incidents).toHaveLength(1);
    expect(model.chartPoints[0].uptime).toBe(50);
    expect(deriveStatusModel(status, { ...history, series: [] }, "24h").chartPoints).toEqual([]);
  });
});

it("builds Thai summaries without treating the service's English diagnostics as Thai", () => {
  const english = deriveStatusModel(undefined, {
    service: "all", range: "30d", bucket: "day", summary: {},
    series: [{ start: "2026-12-10T12:00:00Z", services: { supabase: { checks: 2, uptimePct: 50, incidents: 1, avgLatencyMs: 30 } } }],
  }, "30d", "en");
  const thai = deriveStatusModel(undefined, {
    service: "all", range: "30d", bucket: "day", summary: {},
    series: [{ start: "2026-12-10T12:00:00Z", services: { supabase: { checks: 2, uptimePct: 50, incidents: 1, avgLatencyMs: 30 } } }],
  }, "30d", "th");
  expect(thai.incidents[0].message).toContain("ตรวจไม่ผ่าน 1 ครั้ง");
  expect(thai.chartPoints[0].label).not.toEqual(english.chartPoints[0].label);
  expect(thai.chartPoints[0].uptime).toEqual(english.chartPoints[0].uptime);
  const diagnostic = deriveStatusModel({
    ...status,
    checks: { ...status.checks, stripe: { status: "error", latencyMs: 5, message: "Stripe unreachable" } },
  }, undefined, "24h", "th");
  expect(diagnostic.incidents[0]).toMatchObject({ message: "Stripe unreachable", messageLang: "en" });
});

it("does not present a previous range as the selected range", () => {
  const stripe = { checks: 2, uptimePct: 50, avgLatencyMs: 30, incidents: 1 };
  const history: HistoryData = { service: "all", range: "24h", bucket: "hour", summary: { stripe }, series: [{ start: status.timestamp, services: { stripe } }] };
  const different = deriveStatusModel(status, history, "7d");
  expect(different.chartPoints).toEqual([]);
  expect(different.incidents).toEqual([]);
  expect(different.serviceSummaries.find(x => x.service === "stripe")?.uptimePct).toBeNull();
  expect(deriveStatusModel(status, history, "24h").chartPoints).toHaveLength(1);
});

it("does not classify system health without a live snapshot", () => {
  expect(deriveStatusModel(undefined, undefined, "24h").banner).toBe("unknown");
});
