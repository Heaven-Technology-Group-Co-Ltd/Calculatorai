import { z } from "zod";
import { snapshot } from "./snapshot-contract";

export const cacheKey = "https://calculatorai-staging-p31.fzaza555gg.workers.dev/__internal/qa/snapshot/v1";
const entry = z.object({
  report: snapshot,
  readAt: z.number().int().nonnegative(),
  rpcMs: z.number().nonnegative(),
  sampleId: z.uuid(),
});
type Entry = z.infer<typeof entry>;
export interface EdgeScope {
  cache: Pick<Cache, "match" | "put">;
  read: () => Promise<unknown>;
  waitUntil: (work: Promise<void>) => void;
}

function usable(record: Entry, now: number) {
  const age = now - Date.parse(record.report.observedAt);
  const elapsed = now - record.readAt;
  return elapsed >= 0 && elapsed < 18_000 && age >= -5000 && age <= 120_000;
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
  const raw = await scope.read();
  const rpcMs = performance.now() - started;
  const report = raw === null ? null : snapshot.parse(raw);
  const record = { report, readAt: Date.now(), rpcMs, sampleId: crypto.randomUUID() };
  if (report) {
    const candidate = { ...record, report };
    if (usable(candidate, Date.now())) await store(scope, candidate);
  }
  return record;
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
  return { ...stored, lookupMs, mode: renew ? "refresh" : "hit" };
}
