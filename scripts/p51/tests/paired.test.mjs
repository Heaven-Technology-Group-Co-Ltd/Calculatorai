import { test, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { GET as before } from "p51-baseline";
import { GET as after } from "@/app/api/analytics/formulas/route";

const fixture = vi.hoisted(() => ({ rows: [] }));
vi.mock("@/lib/admin/admin-gate", () => ({
  checkAdminGate: async () => ({ ok: true, user: { id: "admin" } }),
}));
vi.mock("@/lib/supabase-client", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({ select: () => ({ gte: async () => ({ data: fixture.rows }) }) }),
  }),
}));

function generate(count) {
  return Array.from({ length: count }, (_, index) => ({
    formula_id: "formula-" + (index % 23),
    created_at: new Date(Date.UTC(2026, 9, 16) + index * 2501000).toISOString(),
  }));
}

const request = new NextRequest("https://example.invalid/api/analytics/formulas");
async function invoke(handler) {
  const reply = await handler(request);
  if (reply.status !== 200) throw new Error("Unexpected response " + reply.status);
  return reply.text();
}

async function measure(handler, expected, samples) {
  const start = performance.now();
  const body = await invoke(handler);
  samples.push(performance.now() - start);
  if (body !== expected) throw new Error("Response mismatch");
}

function summarize(samples, cpu) {
  const ordered = [...samples].sort((a,b) => a-b);
  const quantile = p => ordered[Math.ceil(samples.length * p) - 1];
  return { p50: quantile(.5), p95: quantile(.95), p99: quantile(.99),
    cpuMs: (cpu.user + cpu.system) / 1000 / samples.length, samples };
}

async function batch(handler, expected, repetitions = 100) {
  const samples = [];
  const start = process.cpuUsage();
  for (let index = 0; index < repetitions; index++) await measure(handler, expected, samples);
  return summarize(samples, process.cpuUsage(start));
}

async function paired(count) {
  fixture.rows = generate(count);
  const expected = await invoke(before);
  for (let index = 0; index < 8; index++) {
    expect(await invoke(before)).toBe(expected);
    expect(await invoke(after)).toBe(expected);
  }
  const trials = [];
  for (let trial = 1; trial <= 3; trial++) {
    const order = trial % 2 ? { before, after } : { after, before };
    const pair = { trial, count };
    for (const [name,handler] of Object.entries(order)) pair[name] = await batch(handler, expected);
    trials.push(pair);
  }
  return trials;
}

const variant = process.env.P51_VARIANT;
const metadata = { node: process.version, zone: Intl.DateTimeFormat().resolvedOptions().timeZone };

test.skipIf(variant)("compare serialized formula responses and paired handler times", async () => {
  const trials = [];
  for (const count of [0, 100, 1000]) trials.push(...await paired(count));
  writeFileSync(".wrangler/p51/paired.json", JSON.stringify({ metadata, trials }));
});

test.runIf(variant)("measure one implementation per process", async () => {
  expect(["before", "after"]).toContain(variant);
  const handler = variant === "before" ? before : after;
  const trials = [];
  for (const [count, warmup, repetitions] of [[0, 500, 5000], [100, 30, 300], [1000, 10, 100]]) {
    fixture.rows = generate(count);
    const expected = await invoke(handler);
    for (let index = 0; index < warmup; index++) expect(await invoke(handler)).toBe(expected);
    const digest = createHash("sha256").update(expected).digest("hex");
    trials.push({ count, digest, ...await batch(handler, expected, repetitions) });
  }
  writeFileSync(".wrangler/p51/" + variant + ".json", JSON.stringify({ metadata, trials }));
});
