import type { SupabaseClient } from "@supabase/supabase-js";
import { ApiError } from "@/lib/api-response";
import { TrafficSummary } from "./traffic-summary";

const MAX_ROWS = 50_000;
const MAX_PAGES = 128;
const MAX_BYTES = 16 * 1024 * 1024;
const DEADLINE_MS = 8_000;
const PAGE_SIZE = 1_000;

function unavailable() {
  return ApiError.unavailable("Traffic analytics unavailable");
}

interface Scan {
  client: SupabaseClient;
  start: string;
  end: string;
  signal: AbortSignal;
  deadline: number;
}

function checkDeadline(scan: Scan) {
  if (scan.signal.aborted || performance.now() >= scan.deadline) throw unavailable();
}

async function countVisits(scan: Scan) {
  checkDeadline(scan);
  const { count, error } = await scan.client.from("page_views")
    .select("id", { count: "exact", head: true })
    .gte("created_at", scan.start).lt("created_at", scan.end)
    .abortSignal(scan.signal);
  if (error || count === null || !Number.isSafeInteger(count) || count < 0 || count > MAX_ROWS) {
    throw unavailable();
  }
  return count;
}

async function readPage(scan: Scan, cursor: string) {
  checkDeadline(scan);
  const query = scan.client.from("page_views").select("id,path,referrer,country")
    .gte("created_at", scan.start).lt("created_at", scan.end)
    .order("id", { ascending: true }).limit(PAGE_SIZE);
  if (cursor) query.gt("id", cursor);
  const reply = await query.abortSignal(scan.signal);
  if (reply.error || !Array.isArray(reply.data) || reply.data.length > PAGE_SIZE) throw unavailable();
  return reply.data;
}

async function readTraffic(scan: Scan) {
  const expected = await countVisits(scan);
  const summary = new TrafficSummary();
  const encoder = new TextEncoder();
  let bytes = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const rows = await readPage(scan, summary.cursor);
    bytes += encoder.encode(JSON.stringify(rows)).byteLength;
    if (bytes > MAX_BYTES || summary.size + rows.length > expected) throw unavailable();
    if (!rows.length) {
      const finalCount = await countVisits(scan);
      if (summary.size !== expected || finalCount !== expected) throw unavailable();
      const rankings = summary.rankings();
      checkDeadline(scan);
      return rankings;
    }
    for (const row of rows) summary.append(row);
  }
  throw unavailable();
}

export async function trafficForLast30Days(client: SupabaseClient) {
  const cutoff = Date.now();
  const controller = new AbortController();
  const scan: Scan = {
    client,
    start: new Date(cutoff - 30 * 86_400_000).toISOString(),
    end: new Date(cutoff).toISOString(),
    signal: controller.signal,
    deadline: performance.now() + DEADLINE_MS,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(unavailable());
    }, DEADLINE_MS);
  });
  try {
    return await Promise.race([readTraffic(scan), timeout]);
  } catch {
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
}
