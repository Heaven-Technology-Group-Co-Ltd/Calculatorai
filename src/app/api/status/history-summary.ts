import { SERVICES, type Range, type RangeStats, type ServiceRangeStats } from "@/lib/status/status-model";

const DAY = 86_400_000;
export const HISTORY_WINDOW = 30 * DAY;

export interface HealthSample {
  service: string;
  status: string;
  latency_ms: number | null;
  created_at: string;
}

function counters() {
  return { checks: 0, healthy: 0, latency: 0 };
}

type Counters = ReturnType<typeof counters>;

function bucket() {
  const services = new Map<string, Counters>();
  for (const service of SERVICES) services.set(service, counters());
  return { overall: counters(), services };
}

function record(counts: Counters, sample: HealthSample) {
  counts.checks++;
  if (sample.status === "ok") counts.healthy++;
  counts.latency += sample.latency_ms ?? 0;
}

function add(target: ReturnType<typeof bucket>, sample: HealthSample) {
  const service = target.services.get(sample.service);
  if (!service) return;
  record(service, sample);
  record(target.overall, sample);
}

function summarize({ checks, healthy, latency }: Counters): ServiceRangeStats {
  return {
    uptimePct: checks ? Math.round((healthy / checks) * 100 * 10) / 10 : null,
    avgLatencyMs: checks ? Math.round(latency / checks) : 0,
    checks,
    incidents: checks - healthy,
  };
}

function finish(target: ReturnType<typeof bucket>): RangeStats {
  const services: Record<string, ServiceRangeStats> = {};
  for (const [service, counts] of target.services) services[service] = summarize(counts);
  return { ...summarize(target.overall), services };
}

export function summarizeHistory(rows: readonly HealthSample[], now: number): Record<Range, RangeStats> {
  const day = bucket();
  const week = bucket();
  const month = bucket();
  for (const sample of rows) {
    const age = now - Date.parse(sample.created_at);
    if (age <= HISTORY_WINDOW) add(month, sample);
    if (age <= 7 * DAY) add(week, sample);
    if (age <= DAY) add(day, sample);
  }
  return { "24h": finish(day), "7d": finish(week), "30d": finish(month) };
}
