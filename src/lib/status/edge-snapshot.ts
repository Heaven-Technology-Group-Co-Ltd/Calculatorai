import { z } from "zod";
import { snapshot } from "./snapshot-contract";

export const cacheKey = "https://calculatorai-staging-p31-shared.fzaza555gg.workers.dev/__internal/qa/snapshot/v1";
const entry = z.object({
  report: snapshot,
  readAt: z.number().int().nonnegative(),
  rpcMs: z.number().nonnegative(),
  sampleId: z.uuid(),
});
type Entry = z.infer<typeof entry>;
export const origin = entry.extend({ report: snapshot.nullable(), waited: z.boolean() });
export type Origin = z.infer<typeof origin>;
export interface EdgeScope {
  cache: Pick<Cache, "match" | "put">;
  read: () => Promise<Origin>;
  waitUntil: (work: Promise<void>) => void;
}

export function usable(record: Entry, now: number) {
  const age = now - Date.parse(record.report.observedAt);
  const elapsed = now - record.readAt;
  return elapsed >= 0 && elapsed < 18_000 && age >= -5000 && age <= 180_000;
}

async function lookup(scope: EdgeScope) {
  try {
    const stored = await scope.cache.match(cacheKey);
    if (!stored) return null;
    const record = entry.parse(await stored.json());
    return usable(record, Date.now()) ? record : null;
  } catch {
    console.warn("QA edge lookup failed");
    return null;
  }
}

async function store(scope: EdgeScope, record: Entry) {
  try {
    const response = Response.json(record, { headers: { "Cache-Control": "public, max-age=18" } });
    await scope.cache.put(cacheKey, response);
  } catch {
    console.warn("QA edge storage failed");
  }
}

async function refresh(scope: EdgeScope) {
  const started = performance.now();
  const record = await scope.read();
  const shieldMs = performance.now() - started;
  if (record.report) {
    const candidate = entry.parse(record);
    if (usable(candidate, Date.now())) await store(scope, candidate);
  }
  return { ...record, shieldMs };
}

async function background(scope: EdgeScope) {
  try {
    await refresh(scope);
  } catch {
    console.warn("QA snapshot refresh failed");
  }
}

export async function edgeSnapshot(scope: EdgeScope) {
  const start = performance.now();
  const stored = await lookup(scope);
  const lookupMs = performance.now() - start;
  if (!stored) return { ...await refresh(scope), lookupMs, mode: "miss" };
  const renew = Date.now() - stored.readAt >= 8000;
  if (renew) scope.waitUntil(background(scope));
  return { ...stored, waited: false, shieldMs: null, lookupMs, mode: renew ? "refresh" : "hit" };
}
