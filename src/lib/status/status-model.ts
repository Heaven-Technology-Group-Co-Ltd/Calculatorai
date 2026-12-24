import { formatBucketLabel } from "@/app/status/utils";

export const SERVICES = ["supabase", "stripe", "smtp", "nextjs"] as const;
export type ServiceKey = (typeof SERVICES)[number];
export type CheckStatus = "ok" | "error" | "degraded" | "unknown";
export type Range = "24h" | "7d" | "30d";

export interface ServiceCheck {
  status: CheckStatus;
  latencyMs: number;
  message?: string;
}

export interface ServiceRangeStats {
  // null = no samples in range (health_checks only written on poll), not 100% uptime
  uptimePct: number | null;
  avgLatencyMs: number;
  checks: number;
  incidents: number;
}

export interface RangeStats extends ServiceRangeStats {
  services: Record<string, ServiceRangeStats>;
}

export interface StatusData {
  observedAt?: string | null;
  stale?: boolean;
  status: "operational" | "degraded";
  maintenanceMode: boolean;
  maintenanceMessage: string | null;
  checks: Record<string, ServiceCheck>;
  stats: Record<Range, RangeStats>;
  totalLatencyMs: number;
  timestamp: string;
}

export interface BucketStats {
  checks: number;
  uptimePct: number | null;
  avgLatencyMs: number;
  incidents: number;
}

export interface HistoryData {
  service: string;
  range: Range;
  bucket: "hour" | "day";
  series: { start: string; services: Record<string, BucketStats | null> }[];
  summary: Record<string, BucketStats>;
}

export interface Incident {
  id: string;
  time: string;
  service: string;
  message: string;
  messageLang?: "en";
  kind: "error" | "degraded";
}

export type StatusRange = Range;
export type StatusResponse = StatusData;
export type StatusHistoryResponse = HistoryData;

type ChartPoint = Record<string, string | number | null>;

function historyPoint(start: string, services: Record<string, BucketStats | null>, range: Range, lang: "th" | "en"): ChartPoint {
  const samples = SERVICES.map((service) => services[service]).filter(
    (sample): sample is BucketStats & { uptimePct: number } => sample != null && sample.uptimePct !== null,
  );
  const uptime = samples.length ? Math.round(samples.reduce((sum, sample) => sum + sample.uptimePct, 0) / samples.length * 10) / 10 : null;
  const point: ChartPoint = { key: start, label: formatBucketLabel(start, range, lang), uptime };
  for (const service of SERVICES) point[service] = services[service]?.avgLatencyMs ?? null;
  return point;
}

function liveIncidents(status: StatusData | undefined, lang: "th" | "en"): Incident[] {
  if (!status) return [];
  return SERVICES.flatMap((service) => {
    const check = status.checks[service];
    if (!check || check.status === "ok") return [];
    const fallback = lang === "th"
      ? { error: "ตรวจสอบไม่ผ่าน", unknown: "ไม่ทราบสถานะ", degraded: "ทำงานช้าลง" }
      : { error: "Check failing", unknown: "Status unknown", degraded: "Running degraded" };
    const message = check.message ?? fallback[check.status];
    return [{ id: `live-${service}`, time: status.timestamp, service, message, ...(check.message && { messageLang: "en" as const }), kind: check.status === "error" ? "error" as const : "degraded" as const }];
  });
}

function bucketIncidents(start: string, services: Record<string, BucketStats | null>, lang: "th" | "en"): Incident[] {
  return SERVICES.flatMap((service) => {
    const stats = services[service];
    if (!stats || stats.incidents <= 0 || stats.uptimePct === null) return [];
    const message = lang === "th"
      ? `ตรวจไม่ผ่าน ${stats.incidents} ครั้ง · พร้อมใช้งาน ${stats.uptimePct}% · เฉลี่ย ${stats.avgLatencyMs} มิลลิวินาที`
      : `${stats.incidents} failed check${stats.incidents > 1 ? "s" : ""} · ${stats.uptimePct}% uptime · avg ${stats.avgLatencyMs}ms`;
    return [{ id: `${start}-${service}`, time: start, service, message, kind: stats.uptimePct < 50 ? "error" as const : "degraded" as const }];
  });
}

function getLiveUptime(status: StatusData | undefined, service: ServiceKey, range: Range): number | null {
  return status?.stats[range]?.services[service]?.uptimePct ?? null;
}

function summarizeService(service: ServiceKey, status: StatusData | undefined, history: HistoryData | undefined, range: Range) {
  const historyStats = history?.summary[service];
  return { service, check: status?.checks[service], uptimePct: historyStats?.uptimePct ?? getLiveUptime(status, service, range) };
}

function deriveBanner(status: StatusData | undefined, failing: ServiceKey[]): "unknown" | "maintenance" | "operational" | "outage" | "degraded" {
  if (!status) return "unknown";
  if (status.maintenanceMode) return "maintenance";
  if (failing.length === 0) return "operational";
  return failing.some((service) => status?.checks[service]?.status === "error") ? "outage" : "degraded";
}

export function deriveStatusModel(status: StatusData | undefined, history: HistoryData | undefined, range: Range, lang: "th" | "en" = "en") {
  const selectedHistory = history?.range === range ? history : undefined;
  const chartPoints: ChartPoint[] = [];
  const fullLabels = new Map<string, string>();
  const incidents = liveIncidents(status, lang);
  const serviceSummaries = SERVICES.map((service) => summarizeService(service, status, selectedHistory, range));
  const failing = serviceSummaries.filter(({ check }) => check?.status !== "ok").map(({ service }) => service);
  for (const bucket of selectedHistory?.series ?? []) {
    const point = historyPoint(bucket.start, bucket.services, range, lang);
    chartPoints.push(point);
    const date = new Date(bucket.start);
    fullLabels.set(String(point.label), range === "24h" ? date.toLocaleString(lang) : date.toLocaleDateString(lang, { weekday: "short", year: "numeric", month: "short", day: "numeric" }));
    incidents.push(...bucketIncidents(bucket.start, bucket.services, lang));
  }
  incidents.sort((left, right) => new Date(right.time).getTime() - new Date(left.time).getTime());
  const values = chartPoints.map((point) => point.uptime).filter((value): value is number => typeof value === "number");
  return { chartPoints, fullLabels, incidents: incidents.slice(0, 20), serviceSummaries, failing, healthyCount: SERVICES.length - failing.length, banner: deriveBanner(status, failing), hasUptime: values.length > 0, hasLatency: chartPoints.some((point) => SERVICES.some((service) => point[service] !== null)), uptimeDomain: [values.length ? Math.max(0, Math.floor(Math.min(...values) - 5)) : 90, 100] as [number, number] };
}
