import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cacheKey, edgeSnapshot, origin, type EdgeScope } from "../edge-snapshot";
import { publicReport } from "../snapshot-contract";
import worker, { QaSnapshot } from "../../../p31";

function fixture(age = 0) {
  const keys = ["supabase", "stripe", "smtp", "nextjs"];
  const metrics = { checks: 1, incidents: 0, avgLatencyMs: 21, uptimePct: 100 };
  const services = Object.fromEntries(keys.map(key => [key, metrics]));
  const range = { ...metrics, checks: 4, services };
  return {
    observedAt: new Date(Date.now() - age).toISOString(), maintenanceMode: false,
    checks: Object.fromEntries(keys.map(key => [key, { status: "ok", latencyMs: 21 }])),
    stats: { "24h": range, "7d": range, "30d": range },
  };
}

function setup() {
  const tasks: Promise<void>[] = [];
  let stored: Response | undefined;
  const cache = {
    match: vi.fn(async () => stored?.clone()),
    put: vi.fn(async (_key: RequestInfo | URL, response: Response) => { stored = response; }),
  };
  const read = vi.fn<() => Promise<unknown>>().mockResolvedValue(fixture());
  const scope: EdgeScope = { cache, read: async () => origin.parse({
    report: await read(), waited: true, sampleId: crypto.randomUUID(), readAt: Date.now(), rpcMs: 1,
  }), waitUntil: task => tasks.push(task) };
  return { scope, read, cache, tasks };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("reuses the shared entry in a separate reader and refreshes after 8 seconds", async () => {
  const { scope, cache, read, tasks } = setup();
  const first = await edgeSnapshot(scope);
  expect(first.mode).toBe("miss");
  expect(cache.put).toHaveBeenCalledWith(cacheKey, expect.any(Response));
  expect((await edgeSnapshot({ ...scope })).mode).toBe("hit");
  expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(8000);
  read.mockResolvedValue({ ...fixture(), maintenanceMode: true });
  const previous = await edgeSnapshot(scope);
  expect(previous.sampleId).toBe(first.sampleId);
  expect(previous.mode).toBe("refresh");
  await Promise.all(tasks);
  const latest = await edgeSnapshot(scope);
  expect(latest.sampleId).not.toBe(first.sampleId);
  expect(publicReport(latest.report, Date.now(), Date.now()).status).toBe("degraded");
});

it("expires green by observation time even during a valid cache TTL", async () => {
  const { scope, read } = setup();
  read.mockResolvedValue(fixture(179_000));
  await edgeSnapshot(scope);
  vi.advanceTimersByTime(2000);
  const latest = await edgeSnapshot(scope);
  expect(latest.mode).toBe("miss");
  expect(publicReport(latest.report, Date.now(), Date.now())).toMatchObject({ stale: true, status: "degraded" });
});

it.each([null, fixture(181_000), fixture(-60000)])("never stores missing or out-of-bounds snapshots %#", async report => {
  const { scope, cache, read } = setup();
  read.mockResolvedValue(report);
  const entry = await edgeSnapshot(scope);
  expect(cache.put).not.toHaveBeenCalled();
  expect(publicReport(entry.report, Date.now(), Date.now()).status).toBe("degraded");
});

it("does not extend cache life on failed revalidation or reuse expired green", async () => {
  const { scope, read, tasks } = setup();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await edgeSnapshot(scope);
  read.mockRejectedValue(new Error("RPC unavailable"));
  vi.advanceTimersByTime(9000);
  expect((await edgeSnapshot(scope)).mode).toBe("refresh");
  await Promise.all(tasks);
  vi.advanceTimersByTime(9000);
  await expect(edgeSnapshot(scope)).rejects.toThrow("RPC unavailable");
});

it("handles corrupted cache and failed puts without caching invalid RPC responses", async () => {
  const { scope, cache, read } = setup();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  cache.match.mockResolvedValueOnce(Response.json({ wrong: true }));
  cache.put.mockRejectedValue(new Error("unavailable"));
  expect((await edgeSnapshot(scope)).mode).toBe("miss");
  read.mockResolvedValue({ checks: {} });
  await expect(edgeSnapshot(scope)).rejects.toThrow();
  expect(cache.put).toHaveBeenCalledTimes(1);
});

const credentials = { QA_ORIGIN: "https://bbsqdzlzusljoglencmn.supabase.co", QA_PUBLISHABLE_KEY: "sb_publishable_test" };
function bindings(scope: EdgeScope) {
  const actor = new QaSnapshot(scope, credentials);
  return { ...credentials, SHIELD: { idFromName: () => "test", get: () => actor } };
}

const url = "https://example.test/api/status";

it("blocks other bindings, methods and paths before reading", async () => {
  const { scope } = setup();
  const env = bindings(scope);
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  expect((await worker.fetch(new Request(url), { ...env, QA_ORIGIN: "https://example.test" }, scope)).status).toBe(503);
  expect((await worker.fetch(new Request(url, { method: "POST" }), env, scope)).status).toBe(405);
  expect((await worker.fetch(new Request(cacheKey), env, scope)).status).toBe(404);
  expect(network).not.toHaveBeenCalled();
});

it("pins the read RPC, rejects redirects, and separates foreground and stored timings", async () => {
  const { scope, cache } = setup();
  const env = bindings(scope);
  const network = vi.fn().mockResolvedValueOnce(Response.redirect(url)).mockResolvedValueOnce(Response.json(fixture()));
  vi.stubGlobal("fetch", network);
  vi.stubGlobal("caches", { default: cache });
  const call = () => worker.fetch(new Request(url + "?ignored=1"), env, scope);
  expect((await call()).status).toBe(503);
  const first = await call();
  expect(first.headers.get("server-timing")).toContain("snapshot_read;dur=");
  const second = await call();
  expect(second.headers.get("cache-control")).toBe("no-store");
  expect(second.headers.get("server-timing")).toContain("stored_rpc;dur=");
  expect(second.headers.get("server-timing")).not.toContain("snapshot_read");
  expect(second.headers.get("x-qa-sample")).toBe(first.headers.get("x-qa-sample"));
  expect(network).toHaveBeenCalledTimes(2);
  expect(network).toHaveBeenCalledWith(env.QA_ORIGIN + "/rest/v1/rpc/status_p2_read",
    expect.objectContaining({ method: "POST", redirect: "manual" }));
});

it("coalesces simultaneous cold reads and expires the shared record independently", async () => {
  const { scope, tasks } = setup();
  const actor = new QaSnapshot(scope, credentials);
  const network = vi.fn().mockImplementation(async () => Response.json(fixture()));
  vi.stubGlobal("fetch", network);
  const pair = await Promise.all([actor.fetch(), actor.fetch()]);
  expect(await pair[0].json()).toEqual(await pair[1].json());
  expect(network).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(3500);
  expect((await (await actor.fetch()).json()).waited).toBe(false);
  await Promise.all(tasks);
  expect(network).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(8000);
  expect((await (await actor.fetch()).json()).waited).toBe(true);
  expect(network).toHaveBeenCalledTimes(3);
});
