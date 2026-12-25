import { afterEach, expect, it, vi } from "vitest";
import worker from "../index";
import { ColdLab } from "../lab";
import { candidate, baseline, nearest, qa, regions, schedule, week, type Bindings } from "../regions";
import { pair } from "../probe";

const start = Date.parse("2026-12-20T16:00:00Z");

it.each(regions)("runs exactly 2,016 aligned alarms for %s and stops", name => {
  const run = { start, name };
  let slot = schedule(run, start - 60000);
  expect(slot.execute).toBe(false);
  for (let index = 0; index < 2016; index++) {
    const next = slot.next;
    if (!next) throw new Error("Missing slot");
    slot = schedule(run, next + 500);
    if (!slot.execute || slot.index !== index || slot.due !== next) throw new Error("Wrong slot");
  }
  expect(slot.next).toBeNull();
  expect(schedule(run, start + week).execute).toBe(false);
});

it("publishes before the first probe and skips missed slots without drift", () => {
  expect(schedule({ start, name: "publisher" }, start - 30000).next).toBe(start - 15000);
  expect(schedule({ start, name: "apac-se" }, start + 620000)).toMatchObject({ index: 2, next: start + 900000 });
});

it.each([["BKK", "apac-se"], ["NRT", "apac-ne"], ["SYD", "oc"], ["LAX", "wnam"],
  ["IAD", "enam"], ["FRA", "eeur"], ["CDG", "weur"], ["BOM", "apac"]])("routes %s", (colo, hint) => {
  expect(nearest(colo, "AS")).toBe(hint);
});

function fixture(age: number) {
  const metrics = { checks: 1, incidents: 0, avgLatencyMs: 4, uptimePct: 100 };
  const services = ["supabase", "nextjs", "stripe", "smtp"];
  const range = { ...metrics, services: Object.fromEntries(services.map(key => [key, metrics])) };
  return { observedAt: new Date(Date.now() - age).toISOString(), maintenanceMode: false,
    checks: Object.fromEntries(services.map(key => [key, { latencyMs: 4, status: "ok" }])),
    stats: { "24h": range, "7d": range, "30d": range } };
}

function setup() {
  const rows = new Map<string, unknown>();
  const storage = {
    get: async <T>(key: string) => rows.get(key) as T | undefined,
    put: async (key: string, record: unknown) => { rows.set(key, record); },
    list: async () => rows, setAlarm: vi.fn(), getAlarm: async () => null, deleteAlarm: vi.fn(),
  };
  const env: Bindings = { QA_ORIGIN: qa, QA_PUBLISHABLE_KEY: "sb_publishable_test", LAB_TOKEN: "test",
    LAB: { idFromName: name => name, get: () => ({ fetch: async (url, init) => actor.fetch(new Request(url, init)) }) } };
  const actor = new ColdLab({ storage }, env);
  const cache = { match: vi.fn(), put: vi.fn().mockResolvedValue(undefined) };
  vi.stubGlobal("caches", { default: cache });
  const call = (path: string) => worker.fetch(new Request(candidate + path), env, { waitUntil: vi.fn() });
  return { rows, storage, actor, cache, env, call };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("serves an edge miss without calling Supabase or publishing stale green", async () => {
  const { rows, call, cache } = setup();
  const remote = vi.fn();
  vi.stubGlobal("fetch", remote);
  rows.set("report", fixture(5000));
  const first = await call("/api/status");
  expect(first.headers.get("server-timing")).toContain("edge_miss");
  expect((await first.json()).data.status).toBe("operational");
  cache.match.mockResolvedValue(Response.json(fixture(181000)));
  expect((await (await call("/api/status")).json()).data.status).toBe("degraded");
  expect(remote).not.toHaveBeenCalled();
});

it("does not accept copies or alarm controls on public paths", async () => {
  const { call, env } = setup();
  expect((await call("/copy")).status).toBe(404);
  expect((await call("/__lab?station=publisher")).status).toBe(403);
  env.QA_ORIGIN = "https://example.invalid";
  expect((await call("/api/status")).status).toBe(503);
});

it("keeps the newest published observation", async () => {
  const { actor, rows } = setup();
  const latest = fixture(5000);
  for (const report of [latest, fixture(60000)]) {
    await actor.fetch(new Request("https://private/copy", { method: "POST", body: JSON.stringify(report) }));
  }
  expect(rows.get("report")).toEqual(latest);
});

it("records both arms including a timeout and an HTTP failure", async () => {
  const remote = vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", remote);
  const reading = await pair();
  expect(remote.mock.calls.map(args => args[0])).toEqual([baseline + "/api/status", candidate + "/api/status"]);
  expect(reading.p31.code).toBe(0);
  expect(reading.p32.code).toBe(503);
});

it("does not publish twice for a retried alarm and never sends a writer token", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
  const { rows, actor, storage } = setup();
  rows.set("run", { name: "publisher", start });
  const remote = vi.fn().mockResolvedValue(Response.json(fixture(3000)));
  vi.stubGlobal("fetch", remote);
  await actor.alarm();
  await actor.alarm();
  expect(remote).toHaveBeenCalledTimes(1);
  expect(remote.mock.calls[0][0]).toBe(qa + "/rest/v1/rpc/status_p2_read");
  expect(remote.mock.calls[0][1].headers).not.toHaveProperty("x-status-writer");
  expect(rows.get("slot/00000")).toMatchObject({ failed: 0 });
  expect(storage.setAlarm).toHaveBeenCalledWith(start + 45000);
});
