import { z } from "zod";
import { FIELD_LIMITS } from "@/lib/validation/vocabulary";

const visit = z.object({
  id: z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/),
  path: z.string().max(FIELD_LIMITS.pageViewPath).regex(/^\/(?!\/)[^\x00-\x1f\x7f]*$/),
  country: z.string().nullable(),
  referrer: z.string().nullable(),
});

function source(referrer: string | null): string {
  const address = referrer?.trim();
  if (!address) return "unknown";
  try {
    return new URL(address).hostname || "unknown";
  } catch (error) {
    if (error instanceof TypeError) return address;
    throw error;
  }
}

type Counts = Map<string, number>;

function increment(totals: Counts, key: string) {
  totals.set(key, (totals.get(key) ?? 0) + 1);
}

function leaders(totals: Counts, limit: number) {
  return Array.from(totals).sort(([a, left], [b, right]) => {
    if (left !== right) return right - left;
    return a < b ? -1 : a > b ? 1 : 0;
  }).slice(0, limit);
}

export class TrafficSummary {
  private readonly paths: Counts = new Map();
  private readonly countries: Counts = new Map();
  private readonly sources: Counts = new Map();
  private lastId = "";
  private scanned = 0;

  get cursor() { return this.lastId; }
  get size() { return this.scanned; }

  append(row: unknown) {
    const parsed = visit.safeParse(row);
    if (!parsed.success || parsed.data.id <= this.lastId) throw new Error("Invalid traffic page");
    const { id, path, country, referrer } = parsed.data;
    increment(this.paths, path);
    increment(this.countries, country?.trim() || "unknown");
    increment(this.sources, source(referrer));
    this.lastId = id;
    this.scanned++;
  }

  rankings() {
    return {
      topPages: leaders(this.paths, 10).map(([path, views]) => ({ path, views })),
      geography: leaders(this.countries, 10).map(([country, views]) => ({
        country, views, percentage: Math.round(views / this.scanned * 100),
      })),
      referrals: leaders(this.sources, 5).map(([source, views]) => ({ source, views })),
      totalViews: this.scanned,
    };
  }
}
